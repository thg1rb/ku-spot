package seeddemo

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
)

const prefix = "d3a00000-0000-4000-8000-"
const campus = "b5500000-0000-4000-8000-000000000001"

type Dataset struct {
	Users         []User
	Tickets       []Ticket
	Reports       []Report
	AffectedUsers []struct{ TicketID, Username string }
	photos        map[string][]byte
}
type User struct{ ID, Username, Role, DepartmentID string }
type Factors [4]int
type Ticket struct {
	ID, Title, Summary, CategoryID, LocationID, Status, ResolutionSummary, Question, Reply, Image string
	Latitude, Longitude                                                                           float64
	Factors, ReevaluationFactors                                                                  Factors
	ConfirmedOffsetHours, ResolvedOffsetHours, WaitingOffsetHours                                 int
	Assignments                                                                                   []Assignment
	AssignToPresenter                                                                             bool
	Feedback                                                                                      *struct {
		Speed, Quality, Communication, Overall bool
		Comment                                string
		Reasons                                map[string][]string
	}
}
type Assignment struct {
	DepartmentID, CompletionNote, Image, Action string
	CompletedOffsetHours, ActionOffsetHours     int
}
type Report struct {
	ID, Title, Description, LocationID, Reporter, Status, TicketID, RequestedTargetTicketID, RejectionReason string
	Latitude, Longitude                                                                                      float64
	Version, CreatedOffsetHours, SubmittedOffsetHours, ReviewedOffsetHours, CancelledOffsetHours             int
	AssignToPresenter                                                                                        bool
	Images                                                                                                   []string
	Runs                                                                                                     []Analysis
}
type Analysis struct {
	CategoryReason, SeverityRationale string
	Version                           int
	Status, CategoryID, ErrorMessage  string
	Factors                           Factors
	Departments, Keywords             []string
}

func ValidateHost(url string, allow bool) error {
	cfg, err := pgx.ParseConfig(url)
	if err != nil || url == "" {
		return errors.New("invalid DATABASE_URL")
	}
	hosts := []string{cfg.Host}
	for _, fallback := range cfg.Fallbacks {
		hosts = append(hosts, fallback.Host)
	}
	for _, host := range hosts {
		switch host {
		case "localhost", "127.0.0.1", "::1", "db":
		default:
			if !allow {
				return errors.New("non-local database requires --allow-non-local")
			}
		}
	}
	return nil
}
func Load(path, dir string) (Dataset, error) {
	var d Dataset
	raw, err := os.ReadFile(filepath.Clean(path)) // #nosec G304 -- explicit CLI input
	if err != nil {
		return d, err
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if !json.Valid(raw) {
		return d, errors.New("invalid dataset JSON")
	}
	if err := dec.Decode(&d); err != nil {
		return d, err
	}
	if len(d.Users) != 12 || len(d.Reports) != 30 || len(d.Tickets) != 18 {
		return d, errors.New("unexpected demo counts")
	}
	ids := map[string]bool{}
	valid := func(id string) bool {
		if ids[id] || uuid.Validate(id) != nil || !strings.HasPrefix(id, prefix) {
			return false
		}
		ids[id] = true
		return true
	}
	roles := map[string]string{}
	for _, u := range d.Users {
		if !valid(u.ID) || roles[u.Username] != "" {
			return d, errors.New("invalid demo user")
		}
		roles[u.Username] = u.Role
	}
	files := map[string]bool{}
	tickets, err := d.validateTickets(valid, files)
	if err != nil {
		return d, err
	}
	if err := d.validateReports(valid, files, tickets, roles); err != nil {
		return d, err
	}
	return d, d.loadPhotos(dir, files)
}
func (d *Dataset) validateTickets(valid func(string) bool, files map[string]bool) (map[string]bool, error) {
	tickets := map[string]bool{}
	for _, t := range d.Tickets {
		if !valid(t.ID) || !inside(t.Latitude, t.Longitude) || len(t.Assignments) == 0 || !strings.Contains("|CONFIRMED|IN_PROGRESS|RESOLVED|WAITING_INFORMATION|", "|"+t.Status+"|") {
			return nil, fmt.Errorf("invalid ticket %s", t.ID)
		}
		tickets[t.ID] = true
		files[t.Image] = true
		for _, a := range t.Assignments {
			files[a.Image] = true
		}
	}
	return tickets, nil
}
func (d *Dataset) validateReports(valid func(string) bool, files, tickets map[string]bool, roles map[string]string) error {
	for _, r := range d.Reports {
		if err := r.validateText(); err != nil {
			return err
		}
		if !valid(r.ID) || roles[r.Reporter] != "REPORTER" || !inside(r.Latitude, r.Longitude) || !strings.Contains("|CONFIRMED|PENDING_REVIEW|DRAFT|CANCELLED|REJECTED|", "|"+r.Status+"|") || (r.Status == "CONFIRMED") != tickets[r.TicketID] || len(r.Images) == 0 {
			return fmt.Errorf("invalid report %s", r.ID)
		}
		for _, name := range r.Images {
			files[name] = true
		}
	}
	return nil
}
func (d *Dataset) loadPhotos(dir string, files map[string]bool) error {
	delete(files, "")
	d.photos = map[string][]byte{}
	for name := range files {
		if filepath.Base(name) != name || filepath.Ext(name) != ".jpg" {
			return errors.New("invalid image path")
		}
		data, err := os.ReadFile(filepath.Join(dir, name)) // #nosec G304 -- JPEG basename validated above
		if err != nil {
			return err
		}
		if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil || len(data) > 500000 {
			return fmt.Errorf("invalid JPEG %s", name)
		}
		clean, mime, err := media.Sanitize(data)
		if err != nil || mime != "image/jpeg" || len(clean) > 5242880 {
			return fmt.Errorf("invalid sanitized photo %s", name)
		}
		d.photos[name] = clean
	}
	return nil
}
func inside(lat, lng float64) bool {
	return lat >= 13.839 && lat <= 13.858 && lng >= 100.557 && lng <= 100.580
}

func (r Report) validateText() error {
	if len([]rune(r.Title)) > 200 || (r.Status != "DRAFT" && strings.TrimSpace(r.Title) == "") {
		return fmt.Errorf("invalid title for report %s", r.ID)
	}
	for _, run := range r.Runs {
		if run.Status == "COMPLETED" && (strings.TrimSpace(run.CategoryReason) == "" || strings.TrimSpace(run.SeverityRationale) == "") {
			return fmt.Errorf("missing explanation for report %s version %d", r.ID, run.Version)
		}
	}
	return nil
}
