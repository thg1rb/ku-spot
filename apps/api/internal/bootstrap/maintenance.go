package bootstrap

import (
	"context"
	"log/slog"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/application"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/apperror"
)

type maintenance struct {
	threadImages *media.ThreadImageService
	interval     time.Duration
	media        *media.Service
	activity     *media.ActivityService
	identity     *identity.Service
	reports      *reports.Service
	review       *review.Service
}

func (a *Application) RunMaintenance(ctx context.Context) {
	ticker := time.NewTicker(a.maintenance.interval)
	defer ticker.Stop()
	retention := time.NewTicker(24 * time.Hour)
	defer retention.Stop()
	emails := time.NewTicker(time.Minute)
	defer emails.Stop()
	a.RetryFailedEmails(ctx)
	a.wakeThreadSweep()
	a.maintenance.purgeReports(ctx)
	a.maintenance.sweepStaleAIRuns(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-emails.C:
			a.RetryFailedEmails(ctx)
		case <-retention.C:
			a.maintenance.purgeReports(ctx)
		case <-ticker.C:
			a.wakeThreadSweep()
			a.maintenance.run(ctx)
		}
	}
}

func (a *Application) wakeThreadSweep() {
	if a.threadPurger != nil {
		a.threadPurger.Wake()
	}
}

func (m maintenance) run(ctx context.Context) {
	if m.threadImages != nil {
		sweep, cancel := context.WithTimeout(ctx, time.Minute)
		count, err := m.threadImages.PurgeExpiredThreadImages(sweep)
		cancel()
		if err != nil {
			slog.Warn("private thread expiry sweep will retry", "deleted", count)
		}
	}
	mediaCtx, cancelMedia := context.WithTimeout(ctx, time.Minute)
	images, err := m.media.PurgeExpiredStagedImages(mediaCtx)
	cancelMedia()
	if err != nil {
		slog.Error("purge expired staged images", "deleted", images, "error", apperror.Diagnostic(err))
	} else {
		slog.Info("purged expired staged images", "deleted", images)
	}

	if m.activity != nil {
		ctx, cancel := context.WithTimeout(ctx, time.Minute)
		count, err := m.activity.PurgeExpiredActivityImages(ctx)
		cancel()
		if err != nil {
			slog.Error("purge expired activity images", "deleted", count, "error", apperror.Diagnostic(err))
		} else {
			slog.Info("purged expired activity images", "deleted", count)
		}
	}

	sessionCtx, cancelSessions := context.WithTimeout(ctx, 15*time.Second)
	sessions, err := m.identity.PurgeExpiredSessions(sessionCtx)
	cancelSessions()
	if err != nil {
		slog.Error("purge expired sessions", "deleted", sessions, "error", apperror.Diagnostic(err))
	} else {
		slog.Info("purged expired sessions", "deleted", sessions)
	}

	m.sweepStaleAIRuns(ctx)
}

func (m maintenance) sweepStaleAIRuns(ctx context.Context) {
	if m.reports != nil {
		sweepCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		failed, err := m.reports.FailStaleAIRuns(sweepCtx)
		cancel()
		if err != nil {
			slog.Error("sweep stale pending AI analysis runs", "failed", failed, "error", apperror.Diagnostic(err))
		} else if failed > 0 {
			slog.Warn("marked stale pending AI analysis runs failed", "failed", failed)
		}
	}
	if m.review != nil {
		sweepCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		failed, err := m.review.FailStaleReevaluations(sweepCtx)
		cancel()
		if err != nil {
			slog.Error("sweep stale pending ticket re-evaluations", "failed", failed, "error", apperror.Diagnostic(err))
		} else if failed > 0 {
			slog.Warn("marked stale pending ticket re-evaluations failed", "failed", failed)
		}
	}
}

func (m maintenance) purgeReports(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	counts, err := m.reports.PurgeExpiredReports(ctx)
	if err != nil {
		slog.Error("purge expired reports", "deleted", counts.Total, "error", apperror.Diagnostic(err))
	} else {
		slog.Info("purged expired reports", "drafts", counts.Draft, "cancelled", counts.Cancelled)
	}
}

func (a *Application) RetryFailedEmails(ctx context.Context) {
	if ctx.Err() == nil && a.notifications != nil {
		a.notifications.Wake() //nolint:contextcheck // The wake signal leaves execution on the outbox worker context.
	}
}
