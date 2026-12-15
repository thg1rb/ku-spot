package application

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	audit "github.com/thg1rb/ku-spot/apps/api/internal/modules/audit/domain"
	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	masterdata "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/pagination"
)

type Filter struct {
	CampusID             string
	Status               domain.Status
	Search, ReportNumber string
}

type Input struct {
	CampusID                string
	Apply                   func(*domain.Report)
	ImageIDs                *[]string
	Complete                bool
	RequestedTargetTicketID **string
}

type Repository interface {
	AnalysisRepository
	Insert(context.Context, domain.Report) error
	Find(context.Context, string, bool) (domain.Report, error)
	Update(context.Context, domain.Report) error
	List(context.Context, string, Filter, pagination.Query) ([]domain.Report, int64, error)
	Counts(context.Context, string) (domain.ReportCounts, error)
	LockExpired(context.Context, time.Time, int) ([]ExpiredReport, error)
	Delete(context.Context, []string) error
}

type ExpiredReport struct {
	ID     string
	Status domain.Status
}

type Media interface {
	CloneReportImages(ctx context.Context, sourceID, draftID, actorID string) ([]string, error)
	BindToReport(context.Context, string, string, []string) ([]string, error)
	ListByReportIDs(context.Context, []string) (map[string][]domain.AttachedImage, error)
	StorageKeysByReportIDs(context.Context, []string) ([]string, error)
	DeleteObjects(context.Context, []string)
}

type LocationLookup interface {
	IsActiveLocation(context.Context, string) (bool, error)
	ActiveLocations(context.Context) ([]domain.CampusPoint, error)
}

type CampusLookup interface {
	ReportCampus(context.Context, string) (masterdata.Campus, error)
}

type ActiveTicketLookup interface {
	RequireActiveTicket(context.Context, string) error
}

type TxManager interface {
	WithTx(context.Context, func(context.Context) error) error
}

type Numbering interface {
	NextNumber(context.Context, string) (string, error)
}

type AuditRecorder interface {
	Record(context.Context, audit.Entry) error
}

type TriageHook interface {
	AnalyzeRun(context.Context, domain.Report, string)
}

type Rephraser interface {
	Rephrase(context.Context, domain.RephraseInput) (domain.RephraseResult, error)
}

type ReverseGeocoder interface {
	ReverseLookup(ctx context.Context, lat, lng float64) (string, error)
}

const (
	rephraseRateLimit     = 10
	rephraseRateWindow    = time.Minute
	rephraseMaxTracked    = 4096
	maxTriageWorkers      = 8
	triageQueueTimeout    = 15 * time.Second
	triageExecTimeout     = 25 * time.Second
	stalePendingThreshold = 5 * time.Minute
)

type rephraseLimiter struct {
	mu      sync.Mutex
	buckets map[string][]time.Time
}

func (l *rephraseLimiter) allow(userID string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil {
		l.buckets = make(map[string][]time.Time)
	}
	cutoff := now.Add(-rephraseRateWindow)
	if len(l.buckets) >= rephraseMaxTracked {
		for id, times := range l.buckets {
			if len(times) == 0 || !times[len(times)-1].After(cutoff) {
				delete(l.buckets, id)
			}
		}
		if len(l.buckets) >= rephraseMaxTracked {
			clear(l.buckets)
		}
	}
	recent := l.buckets[userID][:0]
	for _, ts := range l.buckets[userID] {
		if ts.After(cutoff) {
			recent = append(recent, ts)
		}
	}
	if len(recent) >= rephraseRateLimit {
		l.buckets[userID] = recent
		return false
	}
	l.buckets[userID] = append(recent, now)
	return true
}

type Service struct {
	repo      Repository
	tx        TxManager
	media     Media
	locations LocationLookup
	campuses  CampusLookup
	numbers   Numbering
	audit     AuditRecorder
	triage    TriageHook
	rephraser Rephraser
	geocoder  ReverseGeocoder
	limiter   rephraseLimiter
	triageSem chan struct{}
	triageWG  sync.WaitGroup
	baseCtx   context.Context
	now       func() time.Time
	tickets   ActiveTicketLookup
}

func New(repo Repository, tx TxManager, media Media, locations LocationLookup, numbers Numbering, recorder AuditRecorder, triage TriageHook, rephraser Rephraser, geocoder ReverseGeocoder, now func() time.Time, tickets ActiveTicketLookup) *Service {
	return &Service{
		repo: repo, tx: tx, media: media, locations: locations, numbers: numbers,
		audit: recorder, triage: triage, rephraser: rephraser, geocoder: geocoder,
		triageSem: make(chan struct{}, maxTriageWorkers), baseCtx: context.Background(),
		now: now, tickets: tickets,
	}
}

func (s *Service) SetCampusLookup(campuses CampusLookup) { s.campuses = campuses }

// SetBaseContext binds background AI triage workers to the server shutdown context.
func (s *Service) SetBaseContext(ctx context.Context) {
	if ctx != nil {
		s.baseCtx = ctx
	}
}

// WaitTriage waits for all dispatched background AI triage goroutines to finish or for ctx to expire.
func (s *Service) WaitTriage(ctx context.Context) error {
	done := make(chan struct{})
	go func() {
		s.triageWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// FailStaleAIRuns transitions orphaned PENDING AI analysis runs older than stalePendingThreshold to FAILED.
func (s *Service) FailStaleAIRuns(ctx context.Context) (int64, error) {
	if s.repo == nil {
		return 0, nil
	}
	now := s.now().UTC()
	return s.repo.FailStalePending(ctx, now.Add(-stalePendingThreshold), "AI analysis timed out after interruption", now)
}

func authorize(actor identity.User, write bool) error {
	switch {
	case actor.IsAnyAdmin():
		return domain.ErrAdmin
	case actor.ID == "" || !actor.IsActive:
		return domain.ErrInactive
	case write && !slices.Contains(actor.Roles, identity.Reporter):
		return domain.ErrForbidden
	default:
		return nil
	}
}

func (s *Service) CreateDraft(ctx context.Context, actor identity.User, input Input) (domain.Report, error) {
	return s.save(ctx, actor, "", "CREATE_DRAFT", input)
}

func (s *Service) UpdateDraft(ctx context.Context, actor identity.User, id string, patch Input) (domain.Report, error) {
	return s.save(ctx, actor, id, "UPDATE_DRAFT", patch)
}

func (s *Service) CreateAndSubmit(ctx context.Context, actor identity.User, input Input) (domain.Report, error) {
	return s.save(ctx, actor, "", "SUBMIT", input)
}

func (s *Service) SubmitDraft(ctx context.Context, actor identity.User, id string, overrides Input) (domain.Report, error) {
	return s.save(ctx, actor, id, "SUBMIT", overrides)
}

func (s *Service) EditPendingReport(ctx context.Context, actor identity.User, id string, input Input) (domain.Report, error) {
	return s.save(ctx, actor, id, "EDIT_PENDING", input)
}

func (s *Service) CancelPendingReport(ctx context.Context, actor identity.User, id string) (domain.Report, error) {
	return s.save(ctx, actor, id, "CANCEL", Input{})
}

func (s *Service) RephraseReport(ctx context.Context, actor identity.User, input domain.RephraseInput) (domain.RephraseResult, error) {
	if err := authorize(actor, true); err != nil {
		return domain.RephraseResult{}, err
	}
	if err := input.Validate(); err != nil {
		return domain.RephraseResult{}, err
	}
	if s.rephraser == nil {
		return domain.RephraseResult{}, domain.ErrAIUnavailable
	}
	if !s.limiter.allow(actor.ID, s.now().UTC()) {
		return domain.RephraseResult{}, domain.ErrRateLimited
	}
	if s.campuses != nil {
		campus, err := s.campuses.ReportCampus(ctx, input.CampusID)
		if err != nil {
			return domain.RephraseResult{}, err
		}
		if input.Lat != nil && !campus.Contains(*input.Lat, *input.Lng) {
			return domain.RephraseResult{}, domain.ErrInvalid
		}
		input.CampusID, input.CampusName = campus.ID, campus.NameTH
	}
	if input.Lat != nil && input.Lng != nil {
		input.LocationName = resolveLocationContext(ctx, input.LocationName, input.LocationDetailNote, input.Lat, input.Lng, s.locations, s.geocoder, input.CampusID, input.CampusName)
		input.LocationDetailNote = nil
	}
	result, err := s.rephraser.Rephrase(ctx, input)
	if err != nil {
		slog.Warn("report rephrase unavailable", "error", apperror.Diagnostic(err))
		return domain.RephraseResult{}, domain.ErrAIUnavailable
	}
	result.Title = strings.TrimSpace(result.Title)
	result.Description = strings.TrimSpace(result.Description)
	if result.Title == "" || utf8.RuneCountInString(result.Title) > 200 || strings.ContainsRune(result.Title, 0) ||
		result.Description == "" || utf8.RuneCountInString(result.Description) > 5000 || strings.ContainsRune(result.Description, 0) {
		return domain.RephraseResult{}, domain.ErrAIUnavailable
	}
	return result, nil
}

func (s *Service) save(ctx context.Context, actor identity.User, id, action string, input Input) (domain.Report, error) {
	if err := authorize(actor, true); err != nil {
		return domain.Report{}, err
	}
	var report domain.Report
	var detached []string
	var pendingRunID string
	err := s.tx.WithTx(ctx, func(tx context.Context) error {
		now := s.now().UTC()
		var err error
		report, err = s.reportForSave(tx, actor.ID, id, action, input, now)
		if err != nil {
			return err
		}
		details, err := s.applyReportAction(tx, &report, input, action, id == "", now)
		if err != nil {
			return err
		}
		detached, err = s.persistReport(tx, actor.ID, &report, input.ImageIDs, id == "")
		if err != nil {
			return err
		}
		pendingRunID, err = s.prepareReportTriage(tx, &report, action, now)
		if err != nil {
			return err
		}
		return s.recordReportAudit(tx, actor, report.ID, action, details)
	})
	if err != nil {
		return domain.Report{}, err
	}
	if s.triage != nil && pendingRunID != "" {
		s.dispatchTriage(report, pendingRunID) //nolint:contextcheck // Triage must survive its request and stop with the service.
	}
	s.media.DeleteObjects(ctx, detached)
	return report, nil
}

func (s *Service) reportForSave(
	ctx context.Context, actorID, id, action string, input Input, now time.Time,
) (domain.Report, error) {
	if id == "" {
		return domain.Report{ID: uuid.NewString(), ReporterID: actorID, Status: domain.Draft, Version: 1, CreatedAt: now}, nil
	}
	if action == "SUBMIT" {
		if err := s.lockDraftHint(ctx, actorID, id, input); err != nil {
			return domain.Report{}, err
		}
	}
	report, err := s.repo.Find(ctx, id, true)
	if err != nil {
		return domain.Report{}, err
	}
	expected := domain.Draft
	if action == "EDIT_PENDING" || action == "CANCEL" {
		expected = domain.PendingReview
	}
	return report, report.Guard(actorID, expected)
}

func (s *Service) lockDraftHint(ctx context.Context, actorID, id string, input Input) error {
	// Read the saved hint before acquiring the ticket then report locks.
	draft, err := s.repo.Find(ctx, id, false)
	if err != nil {
		return err
	}
	if err := draft.Guard(actorID, domain.Draft); err != nil {
		return err
	}
	hint := draft.RequestedTargetTicketID
	if input.CampusID != "" && input.CampusID != draft.CampusID {
		hint = nil
	}
	if input.RequestedTargetTicketID != nil {
		hint = *input.RequestedTargetTicketID
	}
	if hint == nil {
		return nil
	}
	return s.requireActiveTicket(ctx, *hint)
}

func (s *Service) applyReportAction(
	ctx context.Context, report *domain.Report, input Input, action string, creating bool, now time.Time,
) (map[string]any, error) {
	report.UpdatedAt = now
	details := map[string]any{}
	if action == "CANCEL" {
		report.Cancel(now)
		return details, nil
	}
	if err := s.apply(ctx, report, input, action, creating); err != nil {
		return nil, err
	}
	switch action {
	case "SUBMIT":
		if err := s.submitReport(ctx, report, input.RequestedTargetTicketID, creating, now); err != nil {
			return nil, err
		}
		details["requestedTargetTicketId"] = report.RequestedTargetTicketID
	case "EDIT_PENDING":
		details["previousVersion"] = report.Version
		report.Edit(now)
		details["newVersion"] = report.Version
	}
	return details, nil
}

func (s *Service) submitReport(ctx context.Context, report *domain.Report, override **string, creating bool, now time.Time) error {
	if override != nil {
		report.RequestedTargetTicketID = *override
	}
	if creating && report.RequestedTargetTicketID != nil {
		if err := s.requireActiveTicket(ctx, *report.RequestedTargetTicketID); err != nil {
			return err
		}
	}
	number, err := s.numbers.NextNumber(ctx, "RPT")
	if err != nil {
		return err
	}
	report.Submit(number, now)
	return nil
}

func (s *Service) persistReport(ctx context.Context, actorID string, report *domain.Report, imageIDs *[]string, creating bool) ([]string, error) {
	var err error
	if creating {
		err = s.repo.Insert(ctx, *report)
	} else {
		err = s.repo.Update(ctx, *report)
	}
	if err != nil {
		return nil, err
	}
	var detached []string
	if imageIDs != nil {
		detached, err = s.media.BindToReport(ctx, actorID, report.ID, *imageIDs)
		if err != nil {
			return nil, err
		}
	}
	return detached, s.loadImages(ctx, report)
}

func (s *Service) prepareReportTriage(ctx context.Context, report *domain.Report, action string, now time.Time) (string, error) {
	if action == "EDIT_PENDING" {
		if err := s.repo.MarkOutdated(ctx, report.ID); err != nil {
			return "", err
		}
	}
	if s.triage == nil || (action != "EDIT_PENDING" && action != "SUBMIT") {
		return "", nil
	}
	pending := domain.AIAnalysisRun{
		ID:                     uuid.NewString(),
		ReportID:               report.ID,
		ReportVersion:          report.Version,
		Status:                 domain.AIPending,
		RecommendedDepartments: []domain.RecommendedDepartment{},
		Keywords:               []string{},
		SimilarCandidates:      []domain.SimilarCandidate{},
		CreatedAt:              now,
		UpdatedAt:              now,
	}
	if err := s.repo.CreatePending(ctx, pending); err != nil {
		return "", err
	}
	report.LatestAIRun = &pending
	return pending.ID, nil
}

func (s *Service) recordReportAudit(ctx context.Context, actor identity.User, id, action string, details map[string]any) error {
	roles := make([]string, 0, len(actor.Roles))
	for _, role := range actor.Roles {
		roles = append(roles, string(role))
	}
	return s.audit.Record(ctx, audit.Entry{
		EntityType: "REPORT", EntityID: id, Action: action, ActorType: "USER",
		ActorUserID: &actor.ID, ActorRoles: roles, DepartmentID: actor.DepartmentID, Details: details,
	})
}

func (s *Service) requireActiveTicket(ctx context.Context, id string) error {
	if s.tickets == nil {
		return errors.New("active ticket lookup is not configured")
	}
	return s.tickets.RequireActiveTicket(ctx, id)
}

func (s *Service) apply(ctx context.Context, report *domain.Report, input Input, action string, creating bool) error {
	if (action == "EDIT_PENDING" || action == "SUBMIT" && creating) && !input.Complete {
		return domain.ErrInvalid
	}
	if input.RequestedTargetTicketID != nil && action != "SUBMIT" {
		return domain.ErrInvalid
	}
	campus, err := s.prepareCampus(ctx, report, input.CampusID, action, creating)
	if err != nil {
		return err
	}
	if input.Apply != nil {
		input.Apply(report)
	}
	count := 0
	if input.ImageIDs != nil {
		count = len(*input.ImageIDs)
	} else if !creating {
		if err := s.loadImages(ctx, report); err != nil {
			return err
		}
		count = len(report.Images)
	}
	if err := report.Validate(count, action == "CREATE_DRAFT" || action == "UPDATE_DRAFT"); err != nil {
		return err
	}
	if report.Location.Lat != nil && campus.ID != "" && !campus.Contains(*report.Location.Lat, *report.Location.Lng) {
		return domain.ErrInvalid
	}
	return s.validateReportLocation(ctx, report.Location.ID)
}

func (s *Service) prepareCampus(ctx context.Context, report *domain.Report, requested, action string, creating bool) (masterdata.Campus, error) {
	if s.campuses == nil {
		return masterdata.Campus{}, nil
	}
	id := report.CampusID
	if requested != "" {
		id = requested
	}
	campus, err := s.campuses.ReportCampus(ctx, id)
	if err != nil {
		return campus, err
	}
	switching := report.CampusID != "" && campus.ID != report.CampusID
	if !campus.IsActive && (creating || switching || action == "SUBMIT") {
		return campus, apperror.New(422, "VALIDATION_ERROR", "Choose an active campus.")
	}
	if switching {
		report.Location = domain.Location{}
		report.RequestedTargetTicketID = nil
	}
	report.CampusID, report.CampusName = campus.ID, campus.NameTH
	return campus, nil
}

func (s *Service) validateReportLocation(ctx context.Context, id *string) error {
	if id != nil {
		active, err := s.locations.IsActiveLocation(ctx, *id)
		if err != nil {
			return err
		}
		if !active {
			return domain.ErrLocationUnavailable
		}
	}
	return nil
}

func (s *Service) dispatchTriage(report domain.Report, runID string) {
	base := s.baseCtx
	if base == nil {
		base = context.Background()
	}
	s.triageWG.Add(1)
	go func() {
		defer s.triageWG.Done()
		queueCtx, cancelQueue := context.WithTimeout(base, triageQueueTimeout)
		select {
		case s.triageSem <- struct{}{}:
			cancelQueue()
			defer func() { <-s.triageSem }()
		case <-queueCtx.Done():
			cancelQueue()
			reason := "AI triage worker queue timed out"
			if base.Err() != nil {
				reason = "AI triage interrupted by server shutdown"
			}
			slog.Warn("report triage skipped before slot available", "report_id", report.ID, "run_id", runID, "reason", reason)
			s.failPendingRun(base, report.ID, runID, reason)
			return
		}
		execCtx, cancelExec := context.WithTimeout(base, triageExecTimeout)
		defer cancelExec()
		defer func() {
			if recover() != nil {
				slog.Error("report triage hook panicked", "report_id", report.ID, "run_id", runID, "version", report.Version)
				s.failPendingRun(base, report.ID, runID, "AI triage worker encountered an unexpected error")
			}
		}()
		s.triage.AnalyzeRun(execCtx, report, runID)
	}()
}

func (s *Service) failPendingRun(ctx context.Context, reportID, runID, message string) {
	if s.repo == nil || runID == "" {
		return
	}
	failCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	if _, err := s.repo.Fail(failCtx, runID, message, s.now().UTC()); err != nil {
		slog.Error("mark skipped AI run failed", "report_id", reportID, "run_id", runID, "error", apperror.Diagnostic(err))
	}
}

func (s *Service) loadImages(ctx context.Context, report *domain.Report) error {
	images, err := s.media.ListByReportIDs(ctx, []string{report.ID})
	report.Images = images[report.ID]
	return err
}

func (s *Service) loadLatestAnalysis(ctx context.Context, report *domain.Report) error {
	runs, err := s.repo.LatestByReportIDs(ctx, []string{report.ID}, false)
	if err != nil {
		return err
	}
	if run, ok := runs[report.ID]; ok {
		report.LatestAIRun = &run
	}
	return nil
}

func (s *Service) GetReport(ctx context.Context, actor identity.User, id string) (domain.Report, error) {
	if err := authorize(actor, false); err != nil {
		return domain.Report{}, err
	}
	report, err := s.repo.Find(ctx, id, false)
	if err != nil {
		return report, err
	}
	if err := domain.CanViewReport(report, domain.Viewer{ID: actor.ID, Active: actor.IsActive, Reviewer: slices.Contains(actor.Roles, identity.Reviewer) && (report.CampusID == "" || actor.CanReviewCampus(report.CampusID))}); err != nil {
		return domain.Report{}, err
	}
	if err := s.loadImages(ctx, &report); err != nil {
		return domain.Report{}, err
	}
	err = s.loadLatestAnalysis(ctx, &report)
	return report, err
}

func (s *Service) ListMyReports(ctx context.Context, actor identity.User, filter Filter, page pagination.Query) (pagination.Result[domain.Report], domain.ReportCounts, error) {
	if err := authorize(actor, false); err != nil {
		return pagination.Result[domain.Report]{}, domain.ReportCounts{}, err
	}
	items, total, err := s.repo.List(ctx, actor.ID, filter, page)
	if err != nil {
		return pagination.Result[domain.Report]{}, domain.ReportCounts{}, err
	}
	ids := make([]string, 0, len(items))
	for _, report := range items {
		ids = append(ids, report.ID)
	}
	images, err := s.media.ListByReportIDs(ctx, ids)
	if err != nil {
		return pagination.Result[domain.Report]{}, domain.ReportCounts{}, err
	}
	for i := range items {
		items[i].Images = images[items[i].ID]
	}
	counts, err := s.repo.Counts(ctx, actor.ID)
	return pagination.New(page, items, total), counts, err
}

func (s *Service) PurgeExpiredReports(ctx context.Context) (domain.ReportCounts, error) {
	const batchSize = 50
	cutoff := s.now().UTC().AddDate(0, 0, -30)
	var total domain.ReportCounts
	for {
		var keys []string
		var batch domain.ReportCounts
		err := s.tx.WithTx(ctx, func(tx context.Context) error {
			rows, err := s.repo.LockExpired(tx, cutoff, batchSize)
			if err != nil || len(rows) == 0 {
				return err
			}
			ids, counts := expiredReportCounts(rows)
			batch = counts
			keys, err = s.media.StorageKeysByReportIDs(tx, ids)
			if err != nil {
				return err
			}
			if err := s.repo.Delete(tx, ids); err != nil {
				return err
			}
			return s.audit.Record(tx, audit.Entry{EntityType: "RETENTION", EntityID: uuid.NewString(),
				Action: "PURGE_EXPIRED_REPORTS", ActorType: "SYSTEM",
				Details: map[string]any{"draftPurged": batch.Draft, "cancelledPurged": batch.Cancelled, "imagesCleaned": len(keys)}})
		})
		if err != nil {
			return total, err
		}
		total.Draft += batch.Draft
		total.Cancelled += batch.Cancelled
		total.Total += batch.Total
		s.media.DeleteObjects(ctx, keys)
		if batch.Total < batchSize {
			return total, nil
		}
	}
}

func isPlaceholderLocation(name string) bool {
	name = strings.TrimSpace(name)
	return strings.HasPrefix(name, "จุดที่ปักหมุดในวิทยาเขต") || name == "วิทยาเขตบางเขน"
}

func expiredReportCounts(rows []ExpiredReport) ([]string, domain.ReportCounts) {
	var batch domain.ReportCounts
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
		if row.Status == domain.Draft {
			batch.Draft++
		} else {
			batch.Cancelled++
		}
	}
	batch.Total = int64(len(ids))
	return ids, batch
}
