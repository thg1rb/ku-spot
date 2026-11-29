package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/auth"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/geocoder"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	auditHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/adapters/inbound/http"
	auditDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/adapters/outbound/postgres"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/application"
	identityHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/inbound/http"
	identityDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/adapters/outbound/postgres"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/application"
	masterHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/adapters/inbound/http"
	masterDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/adapters/outbound/postgres"
	master "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/application"
	mediaHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/inbound/http"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	mediaDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	reportHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/inbound/http"
	reportDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/outbound/postgres"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	reportDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	reviewHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/adapters/inbound/http"
	reviewDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/adapters/outbound/postgres"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticketHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/inbound/http"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/numbering"
)

type Application struct {
	Server      *fiber.App
	Database    *database.Connection
	review      *review.Service
	tickets     *tickets.Service
	maintenance maintenance
}

func (a *Application) Drain(ctx context.Context) error {
	var result error
	if a.review != nil {
		result = a.review.Wait(ctx)
	}
	if a.tickets != nil {
		result = errors.Join(result, a.tickets.Wait(ctx))
	}
	return result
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
	uploadTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.Path, Budget: 25 * time.Second,
	}
	rephraseTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reports/rephrase", Budget: 25 * time.Second,
	}
	aiBase := settings.AIBaseURL
	if aiBase == "" {
		aiBase = settings.AIURL
	}
	aiClient := ai.NewClient(aiBase, settings.AIAPIKey)
	activityUploadTimeout := http.RouteTimeout{Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.ActivityPath, Budget: 25 * time.Second}
	app := http.NewServer(db, aiClient, uploadTimeout, rephraseTimeout, activityUploadTimeout)
	handler, identityService, masterService, auditService := registerIdentity(app, db, settings.Auth, auth.NewGoogle(settings.Auth), time.Now)
	var reverseGeocoder reports.ReverseGeocoder
	if settings.GeocoderEnabled {
		reverseGeocoder = geocoder.NewNominatim(settings.GeocoderBaseURL)
	}
	mediaService, reportService, reviewService, err := registerReports(app, db, handler, objects, reportLocations{masterService}, auditService, reportRephraser{aiClient}, reverseGeocoder, time.Now)
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	ticketService, activityService := registerTicketOperations(app, db, handler, objects, auditService, tickets.NoopNotification{}, time.Now)
	if settings.SwaggerEnabled {
		http.RegisterSwagger(app)
	}
	interval := settings.Storage.CleanupInterval
	if interval <= 0 {
		interval = time.Hour
	}
	return &Application{
		Server: app, Database: db, review: reviewService, tickets: ticketService,
		maintenance: maintenance{interval: interval, media: mediaService, activity: activityService, identity: identityService, reports: reportService},
	}, nil
}

func registerIdentity(app *fiber.App, db *database.Connection, settings config.Auth, provider identity.AuthProvider, clock func() time.Time) (*identityHTTP.Handler, *identity.Service, *master.Service, *audit.Service) {
	auditService := audit.New(auditDB.New(db), clock)
	identityService := identity.New(identityDB.New(db), db, auditService, settings.BootstrapAdminEmails, clock)
	handler := identityHTTP.New(identityService, provider, settings, clock)
	api := app.Group("/api/v1")
	handler.Register(api)
	masterService := master.New(masterDB.Categories(db), masterDB.Departments(db), masterDB.Locations(db), db, auditService)
	masterHTTP.Register(api, masterService, handler)
	api.Get("/admin/audit-logs", handler.OptionalAuth, identityHTTP.RequireExclusiveAdmin, auditHTTP.List(auditService, func(c fiber.Ctx) audit.AdminActor {
		actor, _ := identityHTTP.Actor(c)
		return actor
	}))
	return handler, identityService, masterService, auditService
}

func registerReports(
	app *fiber.App,
	db *database.Connection,
	auth *identityHTTP.Handler,
	store media.ObjectStore,
	locations reportLocations,
	recorder reports.AuditRecorder,
	rephraser reports.Rephraser,
	reverseGeocoder reports.ReverseGeocoder,
	clock func() time.Time,
) (*media.Service, *reports.Service, *review.Service, error) {
	numbers, err := numbering.New(db, clock)
	if err != nil {
		return nil, nil, nil, err
	}
	repo := reportDB.New(db)
	ticketRepo := ticketDB.New(db)
	service := media.New(mediaDB.New(db), store, db, reportVisibility{repo}, clock)
	reportService := reports.New(repo, db, reportMedia{service}, locations, numbers, recorder, reports.NoopTriageHook{}, rephraser, reverseGeocoder, clock, tickets.ActiveTickets{Lookup: ticketRepo})
	api := app.Group("/api/v1")
	mediaHTTP.Register(api, service, auth)
	reportHTTP.Register(api, reportService, auth)
	reviewService := review.New(ticketRepo, repo, reviewDB.New(db), locations, db, numbers, recorder,
		review.NoopHooks{}, review.NoopHooks{}, clock)
	reviewHTTP.Register(api, reviewService, auth)
	return service, reportService, reviewService, nil
}

func registerTicketOperations(
	app *fiber.App, db *database.Connection, auth *identityHTTP.Handler, objects media.ObjectStore,
	recorder reports.AuditRecorder, notify tickets.NotificationHook, clock func() time.Time,
) (*tickets.Service, *media.ActivityService) {
	api := app.Group("/api/v1")
	activity := media.NewActivity(mediaDB.New(db), objects, db, clock)
	ticketService := tickets.New(ticketDB.New(db), db, recorder, activity, notify, clock)
	mediaHTTP.RegisterActivity(api, activity, auth)
	ticketHTTP.Register(api, ticketService, auth)
	return ticketService, activity
}

type reportLocations struct {
	*master.Service
}

func (l reportLocations) ActiveLocations(ctx context.Context) ([]reportDomain.CampusPoint, error) {
	rows, err := l.Service.ActiveLocations(ctx)
	if err != nil {
		return nil, err
	}
	points := make([]reportDomain.CampusPoint, 0, len(rows))
	for _, row := range rows {
		points = append(points, reportDomain.CampusPoint{ID: row.ID, Name: row.Name, Lat: row.Lat, Lng: row.Lng})
	}
	return points, nil
}

type reportRephraser struct {
	client *ai.Client
}

func (r reportRephraser) Rephrase(ctx context.Context, input reportDomain.RephraseInput) (reportDomain.RephraseResult, error) {
	var loc *ai.RephraseLocation
	if input.LocationName != nil || input.LocationDetailNote != nil || input.Lat != nil {
		var parts []string
		if input.LocationName != nil && *input.LocationName != "" {
			parts = append(parts, *input.LocationName)
		}
		if input.LocationDetailNote != nil && *input.LocationDetailNote != "" {
			parts = append(parts, *input.LocationDetailNote)
		}
		name := strings.Join(parts, " - ")
		if utf8.RuneCountInString(name) > 200 {
			name = string([]rune(name)[:200])
		}
		if name != "" || input.Lat != nil {
			loc = &ai.RephraseLocation{Name: name, Latitude: input.Lat, Longitude: input.Lng}
		}
	}
	res, err := r.client.Rephrase(ctx, ai.RephraseRequest{
		Domain:      "campus_facilities",
		Language:    "th",
		Title:       input.Title,
		Description: input.Description,
		Location:    loc,
	})
	if err != nil {
		return reportDomain.RephraseResult{}, err
	}
	return reportDomain.RephraseResult{Title: res.RephrasedTitle, Description: res.RephrasedDescription}, nil
}

type reportVisibility struct {
	reports interface {
		Find(context.Context, string, bool) (reportDomain.Report, error)
	}
}

func (r reportVisibility) ResolveReportVisibility(ctx context.Context, id string) (mediaDomain.Visibility, error) {
	report, err := r.reports.Find(ctx, id, false)
	if errors.Is(err, reportDomain.ErrNotFound) {
		return mediaDomain.Visibility{}, mediaDomain.ErrNotFound
	}
	return mediaDomain.Visibility{OwnerID: report.ReporterID, Status: mediaDomain.ReportStatus(report.Status)}, err
}

type reportMedia struct{ *media.Service }

func (m reportMedia) ListByReportIDs(ctx context.Context, ids []string) (map[string][]reportDomain.AttachedImage, error) {
	rows, err := m.Service.ListByReportIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	items := make(map[string][]reportDomain.AttachedImage, len(ids))
	for _, row := range rows {
		items[row.ReportID] = append(items[row.ReportID], reportDomain.AttachedImage{
			ID: row.ID, FileName: row.FileName, MIMEType: row.MIMEType, SizeBytes: row.SizeBytes,
			SortOrder: row.SortOrder, PreviewURL: row.PreviewURL,
		})
	}
	return items, nil
}
