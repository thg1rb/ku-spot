package application

import (
	"context"
	"errors"
	"testing"
	"time"

	identity "github.com/thg1rb/ku-spot/apps/api/internal/modules/identity/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

type failingLocationLookup struct{}

func (failingLocationLookup) IsActiveLocation(context.Context, string) (bool, error) {
	return false, errors.New("db unavailable")
}

func (failingLocationLookup) ActiveLocations(context.Context) ([]domain.CampusPoint, error) {
	return nil, errors.New("db unavailable")
}

type captureRephraser struct {
	last domain.RephraseInput
}

func (c *captureRephraser) Rephrase(_ context.Context, input domain.RephraseInput) (domain.RephraseResult, error) {
	c.last = input
	return domain.RephraseResult{Title: "หัวข้อใหม่", Description: "รายละเอียดใหม่"}, nil
}

func TestRephraseReportPreservesNonPlaceholderLocationOnFallback(t *testing.T) {
	rephraser := &captureRephraser{}
	service := New(nil, nil, nil, failingLocationLookup{}, nil, nil, NoopTriageHook{}, rephraser, nil, func() time.Time {
		return time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	}, nil)
	actor := identity.User{ID: "user-1", IsActive: true, Roles: []identity.Role{identity.Reporter}}
	lat, lng := 13.8525, 100.5718

	// Real building name sent by client is preserved when DB lookup fails and geocoder is absent.
	building := "อาคารศูนย์เรียนรวม 3 (ศร.3)"
	detail := "ชั้น 2 หน้าลิฟต์"
	if _, err := service.RephraseReport(t.Context(), actor, domain.RephraseInput{
		Title:              "ไฟดับ",
		Description:        "ไฟหน้าลิฟต์ดับ",
		LocationName:       &building,
		LocationDetailNote: &detail,
		Lat:                &lat,
		Lng:                &lng,
	}); err != nil {
		t.Fatal(err)
	}
	if rephraser.last.LocationName == nil || *rephraser.last.LocationName != "อาคารศูนย์เรียนรวม 3 (ศร.3) - ชั้น 2 หน้าลิฟต์" {
		t.Fatalf("expected non-placeholder fallback with detail note, got %v", rephraser.last.LocationName)
	}

	// Generic placeholder name is not passed through as a real place name.
	placeholder := "จุดที่ปักหมุดในวิทยาเขตบางเขน"
	if _, err := service.RephraseReport(t.Context(), actor, domain.RephraseInput{
		Title:        "ไฟดับ",
		Description:  "ไฟหน้าลิฟต์ดับ",
		LocationName: &placeholder,
		Lat:          &lat,
		Lng:          &lng,
	}); err != nil {
		t.Fatal(err)
	}
	if rephraser.last.LocationName != nil {
		t.Fatalf("expected placeholder location to be cleared to nil, got %q", *rephraser.last.LocationName)
	}
}
