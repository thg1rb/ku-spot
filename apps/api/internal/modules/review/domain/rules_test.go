package domain

import (
	"errors"
	"testing"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

func TestReviewGuards(t *testing.T) {
	r := report.Report{Status: report.PendingReview, ReporterID: "owner", Version: 2}
	if !errors.Is(CheckPending("owner", r, 2), ErrSoD) || !errors.Is(CheckTicketSoD("ticket-owner", []string{"ticket-owner"}), ErrSoD) {
		t.Fatal("self-review should fail at both levels")
	}
	if err := CheckPending("ticket-owner", r, 2); err != nil {
		t.Fatalf("ticket ownership is distinct from report ownership: %v", err)
	}
	var stale StaleVersion
	if err := CheckPending("reviewer", r, 1); !errors.As(err, &stale) || stale.Expected != 1 || stale.Current != 2 {
		t.Fatalf("unexpected stale version error: %v", err)
	}
	if err := CheckPending("reviewer", r, 2); err != nil {
		t.Fatalf("current version should pass: %v", err)
	}
}
