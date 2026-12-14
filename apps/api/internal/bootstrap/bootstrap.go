package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/auth"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/geocoder"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	aipolicyDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/domain"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/application"
	feedbackHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/inbound/http"
	feedbackDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/outbound/postgres"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/application"
	identityHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadMemory "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/memory"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type Application struct {
	Server        *fiber.App
	Database      *database.Connection
	review        *review.Service
	tickets       *tickets.Service
	maintenance   maintenance
	notifications *notifications.Service
	threadPurger  *threads.Purger
}

func New(ctx context.Context, settings config.Config) (*Application, error) {
	db, err := database.Open(settings.DatabaseURL)
	if err != nil {
		return nil, err
	}
	if !settings.Auth.GoogleEnabled() {
		slog.Info("Google OAuth is disabled because credentials are incomplete")
	}
	if settings.Auth.AllowsAnyGoogleDomain() {
		slog.Warn("Google OAuth domain restriction is disabled for local testing; any verified Google account can sign in",
			"allowed_domain", settings.Auth.GoogleAllowedDomain, "app_base_url", settings.Auth.AppBaseURL)
	}
	var objects media.ObjectStore
	if settings.Storage.Enabled() {
		s3, err := storage.NewS3(settings.Storage)
		if err == nil && settings.Storage.AutoCreateBucket {
			err = s3.Initialize(ctx)
		}
		if err != nil {
			return nil, errors.Join(fmt.Errorf("initialize media storage: %w", err), db.Close())
		}
		objects = s3
	}
	aiBase := settings.AIBaseURL
	if aiBase == "" {
		aiBase = settings.AIURL
	}
	aiClient := ai.NewClient(aiBase, settings.AIAPIKey)
	app := http.NewServer(db, aiClient, routeTimeouts()...)                                                                                         //nolint:contextcheck // Fiber establishes a separate context for each HTTP request.
	handler, identityService, masterService, auditService := registerIdentity(app, db, settings.Auth, auth.NewGoogle(ctx, settings.Auth), time.Now) //nolint:contextcheck // Registered handlers run on the HTTP request context.
	var reverseGeocoder reports.ReverseGeocoder
	if settings.GeocoderEnabled {
		reverseGeocoder = geocoder.NewNominatim(settings.GeocoderBaseURL)
	}
	sender := email.NewSender(settings.Email)
	notificationService := notifications.New(notificationDB.Repository{DB: db}, sender, strings.TrimRight(settings.Auth.AppBaseURL, "/"))
	hook := emailHooks{notificationService}
	aiPolicyService := registerAIPolicy(app, db, handler, auditService, time.Now)
	aiPolicyService.SetModelCatalog(aipolicyDomain.NewModelCatalog(
		settings.AIModels.DefaultTriageModel,
		settings.AIModels.EmbeddingModel,
		settings.AIModels.AllowedTriageModels,
	)) //nolint:contextcheck // Registered handlers run on the HTTP request context.
	aiAdapter := reportAI{
		client:       aiClient,
		activePolicy: aiPolicyService.ActivePolicy,
		activeModel:  aiPolicyService.ActiveTriageModel,
	}
	mediaService, reportService, reviewService, err := registerReports(app, db, handler, objects, masterService, auditService, aiAdapter, aiAdapter, reverseGeocoder, time.Now, hook) //nolint:contextcheck // Registered handlers run on the HTTP request context.
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	reviewService.SetActivePolicy(aiPolicyService.ActivePolicy)
	ticketService, activityService := registerTicketOperations(app, db, handler, objects, auditService, hook, time.Now) //nolint:contextcheck // Registered handlers run on the HTTP request context.
	notificationService.SetEvidenceReader(activityEvidenceReader{activityService})
	repo := ticketDB.New(db)
	threadImages, threadPurger := registerPrivateThreads(ctx, app, db, handler, objects, auditService, notificationService, ticketService, reviewService)
	feedbackService := feedback.Service{Store: feedbackDB.Repository{Repository: repo, Connection: db}, Audit: auditService}
	ticketService.SetFeedbackReader(feedbackService)
	api := app.Group("/api/v1")
	feedbackHTTP.Register(api, feedbackService, handler)
	analyticsHTTP.Register(api, analytics.Service{Store: analyticsDB.Repository{DB: db}}, handler)
	reportService.SetBaseContext(ctx)
	notificationService.SetBaseContext(ctx)
	if settings.SwaggerEnabled {
		http.RegisterSwagger(app)
	}
	interval := settings.Storage.CleanupInterval
	if interval <= 0 {
		interval = time.Hour
	}
	return &Application{
		Server: app, Database: db, review: reviewService, tickets: ticketService, notifications: notificationService,
		threadPurger: threadPurger,
		maintenance:  maintenance{threadImages: threadImages, interval: interval, media: mediaService, activity: activityService, identity: identityService, reports: reportService, review: reviewService},
	}, nil
}

func registerPrivateThreads(
	ctx context.Context, app *fiber.App, db *database.Connection, handler *identityHTTP.Handler,
	objects media.ObjectStore, auditService *audit.Service, notificationService *notifications.Service,
	ticketService *tickets.Service, reviewService *review.Service,
) (*media.ThreadImageService, *threads.Purger) {
	repo := ticketDB.New(db)
	threadRepo := threadsDB.Repository{Repository: repo, Connection: db}
	hub := threadMemory.NewHub()
	app.Hooks().OnPreShutdown(closeThreadHub(hub))
	threadService := threads.Service{Live: hub, Store: threadRepo, Audit: auditService, Notifications: notificationService, Now: time.Now}
	threadImages := media.NewThreadImages(mediaDB.ThreadRepository{Connection: db}, objects, &threadService, time.Now)
	threadService.Images = threadImages
	threadPurger := threads.NewPurger(threadRepo, threadImages, auditService)
	threadPurger.SetBaseContext(ctx)
	ticketService.SetThreadHooks(&threadService, threadPurger)
	reviewService.SetThreadPurger(threadPurger)
	ticketService.SetThreadPublisher(hub.Publish)
	reviewService.SetThreadPublisher(hub.Publish)
	api := app.Group("/api/v1")
	threadsHTTP.Register(api, threadService, handler)                                                             //nolint:contextcheck // Fiber supplies the request context.
	threadsHTTP.RegisterEvents(api, threads.LiveReader{Thread: threadService, Cursors: threadRepo}, hub, handler) //nolint:contextcheck // Fiber supplies the request context.
	registerThreadImages(api, threadImages, handler)                                                              //nolint:contextcheck // Registered handlers run on the HTTP request context.
	return threadImages, threadPurger
}
