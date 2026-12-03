package domain

import (
	"errors"
	"math"
	"strings"
	"testing"
	"time"
)

func pointer[T any](v T) *T { return &v }

func TestReportValidation(t *testing.T) {
	for _, tc := range []struct {
		name        string
		draft       bool
		images      int
		location    Location
		title       string
		description string
		want        error
	}{
		{"empty draft", true, 0, Location{}, "", "", nil},
		{"draft title only", true, 0, Location{}, "  Broken light  ", "", nil},
		{"draft note", true, 0, Location{DetailNote: pointer("ห้อง 1")}, "", "", nil},
		{"half point", true, 0, Location{Lat: pointer(13.85)}, "", "", ErrInvalid},
		{"not finite", true, 0, Location{Lat: pointer(math.NaN()), Lng: pointer(100.56)}, "", "", ErrInvalid},
		{"outside", true, 0, Location{Lat: pointer(13.8389), Lng: pointer(100.56)}, "", "", ErrInvalid},
		{"southwest", false, 1, Location{Name: pointer(" Gate "), Lat: pointer(13.839), Lng: pointer(100.557)}, " Broken Gate ", " Issue ", nil},
		{"northeast", false, 5, Location{Name: pointer("Gate"), Lat: pointer(13.858), Lng: pointer(100.580)}, "Broken Gate", "Issue", nil},
		{"missing title on submit", false, 1, Location{Name: pointer("Gate"), Lat: pointer(13.85), Lng: pointer(100.56)}, "   ", "Issue", ErrInvalid},
		{"no images", false, 0, Location{Name: pointer("Gate"), Lat: pointer(13.85), Lng: pointer(100.56)}, "Broken Gate", "Issue", ErrInvalid},
		{"six images", true, 6, Location{}, "", "", ErrInvalid},
		{"long title", true, 0, Location{}, strings.Repeat("ก", 201), "", ErrInvalid},
		{"title nul byte", true, 0, Location{}, "bad\x00title", "", ErrInvalid},
		{"long description", true, 0, Location{}, "", strings.Repeat("ก", 5001), ErrInvalid},
		{"long note", true, 0, Location{DetailNote: pointer(strings.Repeat("ก", 256))}, "", "", ErrInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := Report{Title: tc.title, Description: tc.description, Location: tc.location}
			if err := r.Validate(tc.images, tc.draft); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestReportTransitionsAndVisibility(t *testing.T) {
	now := time.Now()
	report := Report{ReporterID: "owner", Status: Draft, Version: 1}
	if err := report.Guard("other", Draft); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	report.Submit("RPT-2026-00001", now)
	if report.Status != PendingReview || report.Version != 1 || report.SubmittedAt == nil {
		t.Fatalf("invalid submitted report: %+v", report)
	}
	report.Edit(now.Add(time.Second))
	if report.Version != 2 {
		t.Fatalf("edited version = %d", report.Version)
	}
	report.Cancel(now.Add(time.Minute))
	if report.Status != Cancelled || report.CancelledAt == nil ||
		!errors.Is(report.Guard("owner", PendingReview), ErrTransition) {
		t.Fatalf("invalid cancelled report: %+v", report)
	}
	for _, status := range []Status{Draft, PendingReview, Confirmed, Rejected, Cancelled} {
		report.Status = status
		for _, tc := range []struct {
			viewer Viewer
			want   error
		}{
			{Viewer{ID: "owner", Active: true}, nil},
			{Viewer{ID: "owner", Admin: true, Active: true}, ErrAdmin},
			{Viewer{ID: "other", Active: true}, ErrNotFound},
			{Viewer{ID: "reviewer", Reviewer: true}, ErrNotFound},
		} {
			if err := CanViewReport(report, tc.viewer); !errors.Is(err, tc.want) {
				t.Fatalf("%v %v: %v", status, tc.viewer, err)
			}
		}
		err := CanViewReport(report, Viewer{ID: "reviewer", Active: true, Reviewer: true})
		if (err == nil) != (status != Draft && status != Cancelled) {
			t.Fatalf("reviewer visibility for %s: %v", status, err)
		}
	}
}

func TestReportGuardForDuplication(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		status Status
		want   error
	}{
		{status: Draft, want: ErrTransition},
		{status: PendingReview, want: ErrTransition},
		{status: Confirmed, want: ErrTransition},
		{status: Rejected, want: nil},
		{status: Cancelled, want: nil},
	} {
		t.Run(string(tc.status), func(t *testing.T) {
			report := Report{ReporterID: "owner", Status: tc.status}
			if err := report.Guard("other", Rejected, Cancelled); !errors.Is(err, ErrNotFound) {
				t.Errorf("non-owner got %v, want %v", err, ErrNotFound)
			}
			if err := report.Guard("owner", Rejected, Cancelled); !errors.Is(err, tc.want) {
				t.Errorf("owner got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestRephraseInputValidation(t *testing.T) {
	for _, tc := range []struct {
		name string
		in   RephraseInput
		want error
	}{
		{"valid minimal", RephraseInput{Title: " ไฟดับ ", Description: " ทางเดินมืด "}, nil},
		{"valid with location", RephraseInput{Title: "ไฟดับ", Description: "มืด", LocationName: pointer(" อาคาร 1 "), Lat: pointer(13.85), Lng: pointer(100.56)}, nil},
		{"blank title", RephraseInput{Title: "   ", Description: "มืด"}, ErrInvalid},
		{"blank description", RephraseInput{Title: "ไฟดับ", Description: "   "}, ErrInvalid},
		{"long title", RephraseInput{Title: strings.Repeat("ก", 201), Description: "มืด"}, ErrInvalid},
		{"long description", RephraseInput{Title: "ไฟดับ", Description: strings.Repeat("ก", 4001)}, ErrInvalid},
		{"half coordinates", RephraseInput{Title: "ไฟดับ", Description: "มืด", Lat: pointer(13.85)}, ErrInvalid},
		{"outside campus", RephraseInput{Title: "ไฟดับ", Description: "มืด", Lat: pointer(13.80), Lng: pointer(100.56)}, ErrInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in := tc.in
			if err := in.Validate(); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestResolvePinLocation(t *testing.T) {
	points := []CampusPoint{
		{ID: "loc-1", Name: "อาคารศูนย์เรียนรวม 3 (ศร.3)", Lat: 13.8476, Lng: 100.5696},
		{ID: "loc-2", Name: "สำนักหอสมุด", Lat: 13.8455, Lng: 100.5712},
	}
	// Exact pin (0m away) -> defined campus location name wins over reverse geocode
	if got := ResolvePinLocation(13.8476, 100.5696, pointer("ชั้น 2"), points, "อย่างอื่น"); got != "อาคารศูนย์เรียนรวม 3 (ศร.3) - ชั้น 2" {
		t.Fatalf("exact pin got %q", got)
	}
	// Pin at Faculty of Forestry (>250m from DB locations) with OSM reverse geocode -> uses OSM name
	if got := ResolvePinLocation(13.8525, 100.5718, nil, points, "คณะวนศาสตร์"); got != "คณะวนศาสตร์" {
		t.Fatalf("reverse geocoded pin got %q", got)
	}
	// Pin ~90m north of ศร.3 when reverse geocode returns empty -> nearby prefix
	if got := ResolvePinLocation(13.8484, 100.5696, nil, points, ""); got != "บริเวณใกล้เคียงอาคารศูนย์เรียนรวม 3 (ศร.3)" {
		t.Fatalf("nearby pin got %q", got)
	}
	// Pin >250m away with no reverse geocode -> detail note only, or empty string (never broad campus name)
	if got := ResolvePinLocation(13.8570, 100.5790, pointer("ริมถนนประตูพหลฯ"), points, ""); got != "ริมถนนประตูพหลฯ" {
		t.Fatalf("far pin with note got %q", got)
	}
	if got := ResolvePinLocation(13.8570, 100.5790, nil, points, ""); got != "" {
		t.Fatalf("far pin without note should be empty, got %q", got)
	}
}
