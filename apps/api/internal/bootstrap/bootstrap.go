package bootstrap

import (
	"context"
	"errors"
	"fmt"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/email"
	analyticsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/inbound/http"
	analyticsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/adapters/outbound/postgres"
	analytics "github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/application"
	feedbackHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/inbound/http"
	feedbackDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/adapters/outbound/postgres"
	feedback "github.com/thg1rb/ku-spot/apps/api/internal/modules/feedback/application"
	notificationDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/adapters/outbound/postgres"
	notifications "github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/application"
	threadsHTTP "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/inbound/http"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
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
	ticketDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/numbering"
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

func (a *Application) Drain(ctx context.Context) error {
	var err error
	if a.review != nil {
		err = errors.Join(err, a.review.Wait(ctx))
	}
	if a.tickets != nil {
		err = errors.Join(err, a.tickets.Wait(ctx))
	}
	if a.maintenance.reports != nil {
		err = errors.Join(err, a.maintenance.reports.WaitTriage(ctx))
	}
	if a.notifications != nil {
		err = errors.Join(err, a.notifications.Wait(ctx))
	}
	if a.threadPurger != nil {
		err = errors.Join(err, a.threadPurger.Wait(ctx))
	}
	return err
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
	duplicateDraftTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reports/:id/duplicate-draft", Budget: 25 * time.Second,
	}
	mergePreviewTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reviewer/tickets/merge/preview", Budget: 25 * time.Second,
	}
	splitPreviewTimeout := http.RouteTimeout{
		Method: fiber.MethodPost, Pattern: "/api/v1/reviewer/tickets/:ticketId/split/preview", Budget: 25 * time.Second,
	}
	aiBase := settings.AIBaseURL
	if aiBase == "" {
		aiBase = settings.AIURL
	}
	aiClient := ai.NewClient(aiBase, settings.AIAPIKey)
	activityUploadTimeout := http.RouteTimeout{Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.ActivityPath, Budget: 25 * time.Second}
	threadUploadTimeout := http.RouteTimeout{Method: fiber.MethodPost, Pattern: "/api/v1" + mediaHTTP.ThreadUploadPath, Budget: 25 * time.Second}
	app := http.NewServer(db, aiClient, uploadTimeout, rephraseTimeout, duplicateDraftTimeout, mergePreviewTimeout, splitPreviewTimeout, activityUploadTimeout, threadUploadTimeout)
	handler, identityService, masterService, auditService := registerIdentity(app, db, settings.Auth, auth.NewGoogle(settings.Auth), time.Now)
	var reverseGeocoder reports.ReverseGeocoder
	if settings.GeocoderEnabled {
		reverseGeocoder = geocoder.NewNominatim(settings.GeocoderBaseURL)
	}
	sender := email.NewSender(settings.Email)
	notificationService := notifications.New(notificationDB.Repository{DB: db}, sender, strings.TrimRight(settings.Auth.AppBaseURL, "/"))
	hook := emailHooks{notificationService}
	aiAdapter := reportAI{aiClient}
	mediaService, reportService, reviewService, err := registerReports(app, db, handler, objects, masterService, auditService, aiAdapter, aiAdapter, reverseGeocoder, time.Now, hook)
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	ticketService, activityService := registerTicketOperations(app, db, handler, objects, auditService, hook, time.Now)
	notificationService.SetEvidenceReader(activityEvidenceReader{activityService})
	repo := ticketDB.New(db)
	threadRepo := threadsDB.Repository{Repository: repo, Connection: db}
	threadService := threads.Service{Store: threadRepo, Audit: auditService, Notifications: notificationService, Now: time.Now}
	threadImages := media.NewThreadImages(mediaDB.ThreadRepository{Connection: db}, objects, &threadService, time.Now)
	threadService.Images = threadImages
	threadPurger := threads.NewPurger(threadRepo, threadImages, auditService)
	threadPurger.SetBaseContext(ctx)
	ticketService.SetThreadHooks(&threadService, threadPurger)
	reviewService.SetThreadPurger(threadPurger)
	feedbackService := feedback.Service{Store: feedbackDB.Repository{Repository: repo, Connection: db}, Audit: auditService}
	ticketService.SetFeedbackReader(feedbackService)
	api := app.Group("/api/v1")
	threadsHTTP.Register(api, threadService, handler)
	mediaHTTP.RegisterThread(api, threadImages, handler)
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
	service := media.New(mediaDB.New(db), store, db, reportVisibility{repo}, clock)
	mediaAdapter := reportMedia{service}
	var triage reports.TriageHook
	if analyzer != nil {
		triage = reports.NewTriageRunner(repo, analyzer, masterData, masterData, reverseGeocoder, mediaAdapter, recorder, clock)
	}
	reportService := reports.New(repo, db, mediaAdapter, masterData, numbers, recorder, triage, rephraser, reverseGeocoder, clock, tickets.ActiveTickets{Lookup: ticketRepo})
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

type reportMasterData struct {
	*master.Service
}

func (m reportMasterData) ActiveLocations(ctx context.Context) ([]reportDomain.CampusPoint, error) {
	rows, err := m.Service.ActiveLocations(ctx)
	if err != nil {
		return nil, err
	}
	points := make([]reportDomain.CampusPoint, 0, len(rows))
	for _, row := range rows {
		points = append(points, reportDomain.CampusPoint{ID: row.ID, Name: row.Name, Lat: row.Lat, Lng: row.Lng})
	}
	return points, nil
}

func (m reportMasterData) ActiveCategories(ctx context.Context) ([]reports.TaxonomyCategory, error) {
	rows, err := m.Service.ActiveCategories(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]reports.TaxonomyCategory, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.TaxonomyCategory{ID: row.ID, Name: row.Name, Description: row.Description})
	}
	return out, nil
}

func (m reportMasterData) ActiveDepartments(ctx context.Context) ([]reports.TaxonomyDepartment, error) {
	rows, err := m.Service.ActiveDepartments(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]reports.TaxonomyDepartment, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.TaxonomyDepartment{ID: row.ID, Name: row.Name, ResponsibilityScope: row.ResponsibilityScope})
	}
	return out, nil
}

type reportAI struct {
	client *ai.Client
}

func (a reportAI) Rephrase(ctx context.Context, input reportDomain.RephraseInput) (reportDomain.RephraseResult, error) {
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
	res, err := a.client.Rephrase(ctx, ai.RephraseRequest{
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

func (a reportAI) Analyze(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
	var loc *ai.RephraseLocation
	if input.LocationName != nil || input.Lat != nil {
		var name string
		if input.LocationName != nil {
			name = *input.LocationName
		}
		if name != "" || input.Lat != nil {
			loc = &ai.RephraseLocation{Name: name, Latitude: input.Lat, Longitude: input.Lng}
		}
	}
	imgs := make([]ai.AnalyzeImageInput, 0, len(input.Images))
	for _, img := range input.Images {
		imgs = append(imgs, ai.AnalyzeImageInput{MIMEType: img.MIMEType, DataBase64: img.DataBase64})
	}
	cats := make([]ai.CategoryOption, 0, len(input.Categories))
	for _, cat := range input.Categories {
		cats = append(cats, ai.CategoryOption{Code: cat.ID, Name: cat.Name, Description: cat.Description})
	}
	depts := make([]ai.DepartmentOption, 0, len(input.Departments))
	for _, dept := range input.Departments {
		depts = append(depts, ai.DepartmentOption{Code: dept.ID, Name: dept.Name, ResponsibilityScope: dept.ResponsibilityScope})
	}
	res, err := a.client.Analyze(ctx, ai.AnalyzeRequest{
		Domain:   "campus_facilities",
		Language: "th",
		Tasks:    input.Tasks,
		Item: ai.AnalyzeItemInput{
			Title:       input.Title,
			Description: input.Description,
			Location:    loc,
			Images:      imgs,
		},
		Taxonomy: ai.AnalyzeTaxonomyInput{
			Categories:  cats,
			Departments: depts,
		},
	})
	if err != nil {
		return reports.AnalyzeOutput{}, err
	}
	out := reports.AnalyzeOutput{
		RequestID: res.RequestID,
		Provider:  res.Provider,
		Model:     res.Model,
		LatencyMS: res.LatencyMS,
		Keywords:  res.Keywords,
	}
	if res.Classification != nil {
		alts := make([]string, 0, len(res.Classification.Alternatives))
		for _, alt := range res.Classification.Alternatives {
			alts = append(alts, alt.CategoryCode)
		}
		out.Classification = &reports.AnalyzeClassification{
			CategoryCode:     res.Classification.CategoryCode,
			Confidence:       res.Classification.Confidence,
			AlternativeCodes: alts,
			Reason:           res.Classification.Reason,
		}
	}
	if res.Severity != nil {
		out.Severity = &reports.AnalyzeSeverity{
			Level:                   res.Severity.Level,
			RiskScore:               res.Severity.RiskScore,
			SafetyRisk:              res.Severity.Factors.SafetyRisk,
			OperationalImpact:       res.Severity.Factors.OperationalImpact,
			AffectedScope:           res.Severity.Factors.AffectedScope,
			Urgency:                 res.Severity.Factors.Urgency,
			SafetyOverrideTriggered: res.Severity.SafetyOverrideTriggered,
			Confidence:              res.Severity.Confidence,
			Reason:                  res.Severity.Reason,
		}
	}
	if len(res.RecommendedDepartments) > 0 {
		out.RecommendedDepartments = make([]reports.AnalyzeDepartment, 0, len(res.RecommendedDepartments))
		for _, rec := range res.RecommendedDepartments {
			out.RecommendedDepartments = append(out.RecommendedDepartments, reports.AnalyzeDepartment{
				DepartmentCode: rec.DepartmentCode,
				Confidence:     rec.Confidence,
				Reason:         rec.Reason,
			})
		}
	}
	if res.Embedding != nil {
		out.Embedding = &reportDomain.Embedding{
			Model:       res.Embedding.Model,
			Dimensions:  res.Embedding.Dimensions,
			TextVersion: res.Embedding.TextVersion,
			Values:      res.Embedding.Values,
		}
	}
	return out, nil
}

func (a reportAI) EmbedTicket(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error) {
	if a.client == nil {
		return reportDomain.Embedding{}, errors.New("AI client is not configured")
	}
	req := ai.EmbedTicketRequest{
		Domain:           "campus_facilities",
		Title:            input.Title,
		Description:      input.Summary,
		ReportEmbeddings: input.ReportEmbeddings,
		SummaryWeight:    summaryWeight,
		ReportsWeight:    reportsWeight,
	}
	if name := strings.TrimSpace(input.LocationName); name != "" {
		req.LocationName = &name
	}
	if cat := strings.TrimSpace(input.CategoryName); cat != "" {
		req.CategoryName = &cat
	}
	if input.ReportEmbeddingMeta != nil && len(input.ReportEmbeddings) > 0 {
		req.ReportEmbeddingMeta = &ai.EmbeddingIdentity{
			Model:       input.ReportEmbeddingMeta.Model,
			Dimensions:  input.ReportEmbeddingMeta.Dimensions,
			TextVersion: input.ReportEmbeddingMeta.TextVersion,
		}
	}
	res, err := a.client.EmbedTicket(ctx, req)
	if err != nil {
		return reportDomain.Embedding{}, err
	}
	return reportDomain.Embedding{
		Model:       res.BlendedEmbedding.Model,
		Dimensions:  res.BlendedEmbedding.Dimensions,
		TextVersion: res.BlendedEmbedding.TextVersion,
		Values:      res.BlendedEmbedding.Values,
	}, nil
}

func toAIDepartmentOptions(depts []review.ReevaluationDepartment) []ai.DepartmentOption {
	out := make([]ai.DepartmentOption, 0, len(depts))
	for _, dept := range depts {
		out = append(out, ai.DepartmentOption{
			Code:                dept.ID,
			Name:                dept.Name,
			ResponsibilityScope: dept.ResponsibilityScope,
		})
	}
	return out
}

func extractSynthesisMeta(res ai.SummarizeTicketResponse) (recDepts []string, rationale, model *string) {
	recDepts = make([]string, 0, len(res.RecommendedDepartments))
	for _, rec := range res.RecommendedDepartments {
		recDepts = append(recDepts, rec.DepartmentCode)
	}
	if r := strings.TrimSpace(res.Severity.Reason); r != "" {
		rationale = &r
	}
	if m := strings.TrimSpace(res.Model); m != "" {
		model = &m
	}
	return recDepts, rationale, model
}

func (a reportAI) SummarizeTicket(ctx context.Context, input review.ReevaluationInput) (review.ReevaluationOutput, error) {
	if a.client == nil {
		return review.ReevaluationOutput{}, errors.New("AI client is not configured")
	}
	sev := string(input.TicketSeverity)
	reportsIn := make([]ai.TicketReportSource, 0, len(input.Reports))
	for _, rep := range input.Reports {
		id := rep.ReportID
		reportsIn = append(reportsIn, ai.TicketReportSource{
			ReportID:     &id,
			Title:        rep.Title,
			Description:  rep.Description,
			LocationName: rep.LocationName,
		})
	}
	var currentTicket *ai.CurrentTicketInput
	if input.TicketTitle != "" && input.TicketSummary != "" {
		currentTicket = &ai.CurrentTicketInput{
			Title:           input.TicketTitle,
			Description:     input.TicketSummary,
			Severity:        &sev,
			DepartmentCodes: input.AssignedDepartmentIDs,
		}
	}
	res, err := a.client.SummarizeTicket(ctx, ai.SummarizeTicketRequest{
		Domain:           "campus_facilities",
		Language:         "th",
		LocationName:     input.LocationName,
		CategoryName:     input.CategoryName,
		CurrentTicket:    currentTicket,
		Reports:          reportsIn,
		Departments:      toAIDepartmentOptions(input.ActiveDepartments),
		IncludeEmbedding: false,
	})
	if err != nil {
		return review.ReevaluationOutput{}, err
	}
	recDepts, rationale, model := extractSynthesisMeta(res)
	return review.ReevaluationOutput{
		SuggestedTitle:           res.TicketTitle,
		SuggestedSummary:         res.TicketDescription,
		SuggestedSeverity:        ticketDomain.Severity(res.Severity.Level),
		RecommendedDepartmentIDs: recDepts,
		Rationale:                rationale,
		ModelVersion:             model,
	}, nil
}

func (a reportAI) MergeTickets(ctx context.Context, input review.MergePreviewInput) (review.MergeTicketsPreview, error) {
	if a.client == nil {
		return review.MergeTicketsPreview{}, errors.New("AI client is not configured")
	}
	toSource := func(src review.MergeTicketContext) ai.MergeTicketSource {
		id := src.ID
		sev := string(src.Severity)
		var cat *string
		if src.CategoryName != "" {
			c := src.CategoryName
			cat = &c
		}
		return ai.MergeTicketSource{
			TicketID:        &id,
			Title:           src.Title,
			Description:     src.Summary,
			LocationName:    src.LocationName,
			CategoryName:    cat,
			Severity:        &sev,
			DepartmentCodes: src.DepartmentIDs,
		}
	}
	cats := make([]ai.CategoryOption, 0, len(input.ActiveCategories))
	for _, cat := range input.ActiveCategories {
		cats = append(cats, ai.CategoryOption{Code: cat.ID, Name: cat.Name, Description: cat.Description})
	}
	res, err := a.client.MergeTickets(ctx, ai.MergeTicketsRequest{
		Domain:       "campus_facilities",
		Language:     "th",
		TargetTicket: toSource(input.Target),
		SourceTicket: toSource(input.Source),
		Categories:   cats,
		Departments:  toAIDepartmentOptions(input.ActiveDepts),
	})
	if err != nil {
		return review.MergeTicketsPreview{}, err
	}
	var suggestedCat *string
	if res.Classification != nil && strings.TrimSpace(res.Classification.CategoryCode) != "" {
		c := strings.TrimSpace(res.Classification.CategoryCode)
		suggestedCat = &c
	}
	recDepts, rationale, model := extractSynthesisMeta(res)
	keywords := make([]string, 0, len(res.Keywords))
	for _, kw := range res.Keywords {
		if trimmed := strings.TrimSpace(kw); trimmed != "" {
			keywords = append(keywords, trimmed)
		}
	}
	return review.MergeTicketsPreview{
		SuggestedTitle:           res.TicketTitle,
		SuggestedSummary:         res.TicketDescription,
		SuggestedCategoryID:      suggestedCat,
		SuggestedSeverity:        ticketDomain.Severity(res.Severity.Level),
		RecommendedDepartmentIDs: recDepts,
		Keywords:                 keywords,
		Rationale:                rationale,
		ModelVersion:             model,
	}, nil
}

func (a reportAI) PreviewSplitTickets(ctx context.Context, input review.SplitPreviewInput) (review.SplitPreview, error) {
	if a.client == nil {
		return review.SplitPreview{}, errors.New("AI client is not configured")
	}
	reports := make([]ai.TicketReportSource, 0, len(input.Reports))
	for _, item := range input.Reports {
		reports = append(reports, ai.TicketReportSource{
			ReportID: &item.ReportID, Title: item.Title, Description: item.Description, LocationName: item.LocationName,
		})
	}
	categories := make([]ai.CategoryOption, 0, len(input.ActiveCategories))
	for _, category := range input.ActiveCategories {
		categories = append(categories, ai.CategoryOption{Code: category.ID, Name: category.Name, Description: category.Description})
	}
	res, confidence, err := a.client.PreviewSplitTickets(ctx, ai.SummarizeTicketRequest{
		Reports: reports, Categories: categories, Departments: toAIDepartmentOptions(input.ActiveDepts),
	})
	if err != nil {
		return review.SplitPreview{}, err
	}
	var categoryID *string
	if res.Classification != nil {
		id := strings.TrimSpace(res.Classification.CategoryCode)
		if id != "" {
			categoryID = &id
		}
	}
	depts, rationale, model := extractSynthesisMeta(res)
	keywords := make([]string, 0, len(res.Keywords))
	for _, word := range res.Keywords {
		if word = strings.TrimSpace(word); word != "" {
			keywords = append(keywords, word)
		}
	}
	return review.SplitPreview{
		MergeTicketsPreview: review.MergeTicketsPreview{
			SuggestedTitle: res.TicketTitle, SuggestedSummary: res.TicketDescription, SuggestedCategoryID: categoryID,
			SuggestedSeverity: ticketDomain.Severity(res.Severity.Level), RecommendedDepartmentIDs: depts,
			Keywords: keywords, Rationale: rationale, ModelVersion: model,
		},
		SeverityConfidence: confidence,
	}, nil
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

func (m reportMedia) ReadByReportID(ctx context.Context, reportID string, maxTotalBytes int) ([]reports.RawReportImage, error) {
	rows, err := m.Service.ReadByReportID(ctx, reportID, maxTotalBytes)
	if err != nil {
		return nil, err
	}
	out := make([]reports.RawReportImage, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.RawReportImage{MIMEType: row.MIMEType, Data: row.Data})
	}
	return out, nil
}

type emailHooks struct{ *notifications.Service }

func (h emailHooks) OnMajorEvent(context.Context, review.MajorEvent) { h.Wake() }

type activityEvidenceReader struct{ *media.ActivityService }

func (r activityEvidenceReader) ReadBoundActivityImage(ctx context.Context, id string) ([]byte, string, error) {
	content, err := r.ActivityService.ReadBoundActivityImage(ctx, id)
	return content.Data, content.MIMEType, err
}
