package domain

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

var (
	ErrSoD                   = errors.New("separation of duties violation")
	ErrInvalid               = errors.New("invalid reviewer decision")
	ErrConfirmVoidRequired   = errors.New("confirm permanent deletion of ticket")
	ErrReasonRequired        = errors.New("rejection reason is required")
	ErrCategoryUnavailable   = errors.New("category is unavailable")
	ErrDepartmentUnavailable = errors.New("department is unavailable")
	ErrLastReportUseMerge    = errors.New("use merge to move the last confirmed report")
	ErrLastReportRemaining   = errors.New("source ticket must retain a confirmed report")
	ErrStaleReevaluation     = errors.New("ticket re-evaluation is stale")
)

type StaleVersion struct{ Expected, Current int }

func (StaleVersion) Error() string { return "the report changed while under review" }

func CheckReportSoD(actorID, reporterID string) error {
	if actorID == reporterID {
		return ErrSoD
	}
	return nil
}

func CheckTicketSoD(actorID string, reporterIDs []string) error {
	if slices.Contains(reporterIDs, actorID) {
		return ErrSoD
	}
	return nil
}

func CheckPending(actorID string, r report.Report, expected int) error {
	if r.Status != report.PendingReview {
		return report.ErrTransition
	}
	if err := CheckReportSoD(actorID, r.ReporterID); err != nil {
		return err
	}
	if expected < 1 {
		return ErrInvalid
	}
	if expected != r.Version {
		return StaleVersion{Expected: expected, Current: r.Version}
	}
	return nil
}

func RequiredText(value string, limit int) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" || strings.ContainsRune(value, 0) || (limit > 0 && utf8.RuneCountInString(value) > limit) {
		return "", ErrInvalid
	}
	return value, nil
}
