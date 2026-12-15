package domain

import (
	"errors"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type Status string

const (
	Draft         Status = "DRAFT"
	PendingReview Status = "PENDING_REVIEW"
	Confirmed     Status = "CONFIRMED"
	Rejected      Status = "REJECTED"
	Cancelled     Status = "CANCELLED"
)

func (s Status) Valid() bool {
	switch s {
	case Draft, PendingReview, Confirmed, Rejected, Cancelled:
		return true
	default:
		return false
	}
}

var (
	ErrTransition          = errors.New("report status does not allow this action")
	ErrInvalid             = errors.New("report fields or attachments are invalid")
	ErrCampusMismatch      = errors.New("the selected records must belong to the same campus")
	ErrLocationUnavailable = errors.New("campus location is unavailable")
	ErrNotFound            = errors.New("report not found")
	ErrAdmin               = errors.New("administrators cannot perform operational actions")
	ErrForbidden           = errors.New("report action is forbidden")
	ErrInactive            = errors.New("an active session is required")
	ErrAIUnavailable       = errors.New("AI text assistance is unavailable")
	ErrRateLimited         = errors.New("too many AI text assistance requests")
)

const (
	ExactLocationRadiusMeters  = 35.0
	NearbyLocationRadiusMeters = 250.0
)

type CampusPoint struct {
	CampusID string
	ID       string
	Name     string
	Lat      float64
	Lng      float64
}

// NearestCampusLocation finds the closest named CampusPoint to (lat, lng) in a single pass.
func NearestCampusLocation(lat, lng float64, locations []CampusPoint) (CampusPoint, float64, bool) {
	var nearest CampusPoint
	best := math.Inf(1)
	found := false
	for i := range locations {
		if strings.TrimSpace(locations[i].Name) == "" {
			continue
		}
		dist := haversineMeters(lat, lng, locations[i].Lat, locations[i].Lng)
		if dist < best {
			best = dist
			nearest = locations[i]
			found = true
		}
	}
	return nearest, best, found
}

// FormatPinLocation builds the AI location context from a precomputed nearest campus point and
// optional reverse-geocoded place name:
//  1. Within 35m of a defined campus location -> exact campus location name
//  2. Otherwise, if reverseGeocodedName is non-empty -> exact place/building from map
//  3. Otherwise, within 250m of a defined campus location -> "บริเวณใกล้เคียง<nearest>"
//  4. Otherwise -> detailNote only, or "" (never falling back to a vague campus-wide name).
func FormatPinLocation(nearest *CampusPoint, distanceMeters float64, detailNote *string, reverseGeocodedName string) string {
	var parts []string
	reverseName := strings.TrimSpace(reverseGeocodedName)
	switch {
	case nearest != nil && distanceMeters <= ExactLocationRadiusMeters:
		parts = append(parts, strings.TrimSpace(nearest.Name))
	case reverseName != "":
		parts = append(parts, reverseName)
	case nearest != nil && distanceMeters <= NearbyLocationRadiusMeters:
		parts = append(parts, "บริเวณใกล้เคียง"+strings.TrimSpace(nearest.Name))
	}
	if detailNote != nil {
		if note := strings.TrimSpace(*detailNote); note != "" {
			parts = append(parts, note)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	combined := strings.Join(parts, " - ")
	if utf8.RuneCountInString(combined) > 200 {
		combined = string([]rune(combined)[:200])
	}
	return combined
}

// ResolvePinLocation resolves a pinned map point against active campus locations and an optional
// reverse-geocoded place name.
func ResolvePinLocation(lat, lng float64, detailNote *string, locations []CampusPoint, reverseGeocodedName string) string {
	nearest, dist, found := NearestCampusLocation(lat, lng, locations)
	if !found {
		return FormatPinLocation(nil, dist, detailNote, reverseGeocodedName)
	}
	return FormatPinLocation(&nearest, dist, detailNote, reverseGeocodedName)
}

func haversineMeters(lat1, lng1, lat2, lng2 float64) float64 {
	const earthRadius = 6371000.0
	dLat := (lat2 - lat1) * math.Pi / 180
	dLng := (lng2 - lng1) * math.Pi / 180
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180)*math.Cos(lat2*math.Pi/180)*
			math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadius * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

type RephraseInput struct {
	CampusID, CampusName string
	Title                string
	Description          string
	LocationName         *string
	LocationDetailNote   *string
	Lat, Lng             *float64
}

type RephraseResult struct {
	Title       string
	Description string
}

func (in *RephraseInput) Validate() error {
	in.Title = strings.TrimSpace(in.Title)
	in.Description = strings.TrimSpace(in.Description)
	if in.Title == "" || utf8.RuneCountInString(in.Title) > 200 || strings.ContainsRune(in.Title, 0) ||
		in.Description == "" || utf8.RuneCountInString(in.Description) > 4000 || strings.ContainsRune(in.Description, 0) ||
		!normalize(in.LocationName, 200) || !normalize(in.LocationDetailNote, 255) {
		return ErrInvalid
	}
	if (in.Lat == nil) != (in.Lng == nil) {
		return ErrInvalid
	}
	if in.Lat != nil && !(Report{CampusID: in.CampusID}).validCoordinateRange(*in.Lat, *in.Lng) {
		return ErrInvalid
	}
	return nil
}

type Location struct {
	ID         *string
	Name       *string
	DetailNote *string
	Lat, Lng   *float64
}

type AttachedImage struct {
	ID         string
	FileName   string
	MIMEType   string
	SizeBytes  int
	SortOrder  int
	PreviewURL string
}

type Report struct {
	CampusName                                                                                     string
	CampusID                                                                                       string
	ID, ReporterID                                                                                 string
	ReportNumber                                                                                   *string
	Status                                                                                         Status
	Version                                                                                        int
	Title, Description                                                                             string
	Location                                                                                       Location
	AIGeneratedTitle, RequestedTargetTicketID, TicketID, TicketNumber, RejectionReason, ReviewedBy *string
	ReviewedAt, SubmittedAt, CancelledAt                                                           *time.Time
	CreatedAt, UpdatedAt                                                                           time.Time
	Images                                                                                         []AttachedImage
	LatestAIRun                                                                                    *AIAnalysisRun
}

type ReportCounts struct {
	Total, Draft, PendingReview, Confirmed, Rejected, Cancelled int64
}

type Viewer struct {
	ID                      string
	Active, Reviewer, Admin bool
}

func CanViewReport(report Report, viewer Viewer) error {
	switch {
	case viewer.Admin:
		return ErrAdmin
	case !viewer.Active || !report.Status.Valid():
		return ErrNotFound
	case report.ReporterID == viewer.ID:
		return nil
	case viewer.Reviewer && (report.Status == PendingReview || report.Status == Rejected || report.Status == Confirmed):
		return nil
	default:
		return ErrNotFound
	}
}

func (r *Report) Validate(imageCount int, draft bool) error {
	if imageCount < 0 || imageCount > 5 || !draft && imageCount == 0 {
		return ErrInvalid
	}
	return r.ValidateContent(draft)
}

func (r *Report) ValidateContent(draft bool) error {
	r.Title = strings.TrimSpace(r.Title)
	r.Description = strings.TrimSpace(r.Description)
	if utf8.RuneCountInString(r.Title) > 200 || strings.ContainsRune(r.Title, 0) ||
		utf8.RuneCountInString(r.Description) > 5000 || strings.ContainsRune(r.Description, 0) ||
		!normalize(r.Location.Name, 200) || !normalize(r.Location.DetailNote, 255) {
		return ErrInvalid
	}
	l := r.Location
	if (l.Lat == nil) != (l.Lng == nil) {
		return ErrInvalid
	}
	if l.Lat != nil && !r.validCoordinateRange(*l.Lat, *l.Lng) {
		return ErrInvalid
	}
	if !draft && (r.Title == "" || r.Description == "" || l.Name == nil || *l.Name == "" || l.Lat == nil) {
		return ErrInvalid
	}
	return nil
}

func (r Report) validCoordinateRange(lat, lng float64) bool {
	if r.CampusID == "" {
		return lat >= 13.839 && lat <= 13.858 && lng >= 100.557 && lng <= 100.580
	}
	return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

func normalize(value *string, limit int) bool {
	if value == nil {
		return true
	}
	*value = strings.TrimSpace(*value)
	return utf8.RuneCountInString(*value) <= limit && !strings.ContainsRune(*value, 0)
}

func (r *Report) Guard(owner string, statuses ...Status) error {
	if r.ReporterID != owner {
		return ErrNotFound
	}
	if !slices.Contains(statuses, r.Status) {
		return ErrTransition
	}
	return nil
}

func (r *Report) Submit(number string, now time.Time) {
	r.Status, r.ReportNumber, r.SubmittedAt, r.UpdatedAt = PendingReview, &number, &now, now
	r.Version = 1
}

func (r *Report) Edit(now time.Time) {
	r.Version++
	r.UpdatedAt = now
}

func (r *Report) Cancel(now time.Time) {
	r.Status, r.CancelledAt, r.UpdatedAt = Cancelled, &now, now
}
