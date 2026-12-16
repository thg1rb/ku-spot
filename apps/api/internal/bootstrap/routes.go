package bootstrap

import (
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/thg1rb/ku-spot/apps/api/internal/config"
	aipolicyHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/adapters/inbound/http"
	aipolicyDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/adapters/outbound/postgres"
	aipolicy "github.com/thg1rb/ku-spot/apps/api/internal/modules/aipolicy/application"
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
	reportHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/inbound/http"
	reportDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/adapters/outbound/postgres"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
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

func registerIdentity(app *fiber.App, db *database.Connection, settings config.Auth, provider identity.AuthProvider, clock func() time.Time) (*identityHTTP.Handler, *identity.Service, *master.Service, *audit.Service) {
	auditService := audit.New(auditDB.New(db), clock)
	identityService := identity.New(identityDB.New(db), db, auditService, settings.BootstrapAdminEmails, settings.GoogleAllowedDomain, clock)
	handler := identityHTTP.New(identityService, provider, settings, clock)
	api := app.Group("/api/v1")
	handler.Register(api)
	masterService := master.New(masterDB.Categories(db), masterDB.Departments(db), masterDB.Locations(db), masterDB.Campuses(db), db, auditService)
	masterHTTP.Register(api, masterService, handler)
	api.Get("/admin/audit-logs", handler.OptionalAuth, identityHTTP.RequireAnyAdmin, auditHTTP.List(auditService, func(c fiber.Ctx) audit.AdminActor {
		actor, _ := identityHTTP.Actor(c)
		return actor
	}))
	return handler, identityService, masterService, auditService
}

func registerAIPolicy(app *fiber.App, db *database.Connection, auth *identityHTTP.Handler, auditService *audit.Service, clock func() time.Time) *aipolicy.Service {
	service := aipolicy.New(aipolicyDB.New(db), db, auditService, clock)
	api := app.Group("/api/v1")
	aipolicyHTTP.Register(api, service, auth)
	return service
}

func registerReports(
	app *fiber.App,
	db *database.Connection,
	auth *identityHTTP.Handler,
	store media.ObjectStore,
	masterService *master.Service,
	recorder reports.AuditRecorder,
	rephraser reports.Rephraser,
	analyzer reports.Analyzer,
	reverseGeocoder reports.ReverseGeocoder,
	clock func() time.Time,
	hooks ...review.NotificationHook,
) (*media.Service, *reports.Service, *review.Service, error) {
	numbers, err := numbering.New(db, clock)
	if err != nil {
		return nil, nil, nil, err
	}
	repo := reportDB.New(db)
	ticketRepo := ticketDB.New(db)
	masterData := reportMasterData{masterService}
	if adapter, ok := rephraser.(reportAI); ok {
		adapter.taxonomy = masterData
		rephraser = adapter
	}
	service := media.New(mediaDB.New(db), store, db, reportVisibility{repo}, clock)
	mediaAdapter := reportMedia{service}
	var triage reports.TriageHook
	if analyzer != nil {
		triage = reports.NewTriageRunner(repo, analyzer, masterData, masterData, reverseGeocoder, mediaAdapter, recorder, clock)
	}
	reportService := reports.New(repo, db, mediaAdapter, masterData, numbers, recorder, triage, rephraser, reverseGeocoder, clock, tickets.ActiveTickets{Lookup: ticketRepo})
	reportService.SetCampusLookup(masterService)
	api := app.Group("/api/v1")
	mediaHTTP.Register(api, service, auth)
	reportHTTP.Register(api, reportService, auth)
	reviewRepo := reviewDB.New(db, repo)
	var notify review.NotificationHook = review.NoopHooks{}
	if len(hooks) > 0 {
		notify = hooks[0]
	}
	reviewService := review.New(ticketRepo, repo, reviewRepo, masterData, db, numbers, recorder,
		review.NoopHooks{}, notify, clock)
	reviewService.SetMatcher(ticketRepo)
	if embedder, ok := analyzer.(tickets.TicketEmbedder); ok && embedder != nil {
		reviewService.SetTicketEmbedder(tickets.NewEmbeddingUpdater(ticketRepo, embedder, clock))
	}
	var summarizer review.TicketSummarizer
	if s, ok := analyzer.(review.TicketSummarizer); ok {
		summarizer = s
	}
	reviewService.SetReevaluation(reviewRepo, summarizer)
	var merger review.TicketMerger
	if m, ok := analyzer.(review.TicketMerger); ok {
		merger = m
	}
	reviewService.SetMerger(reviewRepo, merger, service)
	splitPreviewer, _ := analyzer.(review.SplitPreviewer)
	reviewService.SetReassignment(reviewRepo, splitPreviewer)
	reviewService.SetVoidTicketStore(reviewRepo)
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

func routeTimeouts() []http.RouteTimeout {
	uploadTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.Path, Budget: 25 * time.Second,
	}
	rephraseTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reports/rephrase", Budget: 25 * time.Second,
	}
	duplicateDraftTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reports/:id/duplicate-draft", Budget: 25 * time.Second,
	}
	mergePreviewTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reviewer/tickets/merge/preview", Budget: 25 * time.Second,
	}
	splitPreviewTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reviewer/tickets/:ticketId/split/preview", Budget: 25 * time.Second,
	}
	activityUploadTimeout := http.RouteTimeout{Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.ActivityPath, Budget: 25 * time.Second}
	threadUploadTimeout := http.RouteTimeout{Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.ThreadUploadPath, Budget: 25 * time.Second}
	return []http.RouteTimeout{
		uploadTimeout, rephraseTimeout, duplicateDraftTimeout, mergePreviewTimeout,
		splitPreviewTimeout, activityUploadTimeout, threadUploadTimeout,
	}
}

func registerThreadImages(api fiber.Router, threadImages *media.ThreadImageService, handler *identityHTTP.Handler) {
	mediaHTTP.RegisterThread(api, threadImages, handler)
}
