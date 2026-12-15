package domain

import (
	"errors"
	"slices"
	"strings"
	"time"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

type TicketStatus string

const (
	Confirmed          TicketStatus = "CONFIRMED"
	InProgress         TicketStatus = "IN_PROGRESS"
	WaitingInformation TicketStatus = "WAITING_INFORMATION"
	Resolved           TicketStatus = "RESOLVED"
)

func IsActive(status TicketStatus) bool {
	return status == Confirmed || status == InProgress || status == WaitingInformation
}

func (s TicketStatus) Valid() bool { return IsActive(s) || s == Resolved }

type Severity string

func (s Severity) Valid() bool {
	return s == "CRITICAL" || s == "HIGH" || s == "MEDIUM" || s == "LOW"
}

var (
	ErrNotFound           = errors.New("ticket not found")
	ErrFinal              = errors.New("ticket is final")
	ErrDepartmentRequired = errors.New("select at least one responsible department")
)

type Ticket struct {
	CampusID             string
	ID                   string
	TicketNumber         string
	Title                string
	Summary              string
	Status               TicketStatus
	CategoryID           string
	Severity             Severity
	SeverityAssessment   SeverityAssessment
	Location             report.Location
	ConfirmedBy          string
	ConfirmedAt          time.Time
	ReevaluationRevision int
	ResolvedAt           *time.Time
	ResolutionSummary    *string
	CreatedAt            time.Time
	UpdatedAt            time.Time
}

func (t Ticket) RequireActive() error {
	if !IsActive(t.Status) {
		return ErrFinal
	}
	return nil
}

type DepartmentAssignment struct {
	TicketID       string
	DepartmentID   string
	Name           string
	AssignedBy     string
	AssignedAt     time.Time
	IsCompleted    bool
	CompletedBy    *string
	CompletedAt    *time.Time
	CompletionNote *string
}

type PublicActivityType string

const (
	TicketConfirmed              PublicActivityType = "TICKET_CONFIRMED"
	TicketUpdated                PublicActivityType = "TICKET_UPDATED"
	ReportAttached               PublicActivityType = "REPORT_ATTACHED"
	ReportDetached               PublicActivityType = "REPORT_DETACHED"
	StatusChanged                PublicActivityType = "STATUS_CHANGED"
	DepartmentAdded              PublicActivityType = "DEPARTMENT_ADDED"
	DepartmentRemoved            PublicActivityType = "DEPARTMENT_REMOVED"
	DepartmentAction             PublicActivityType = "DEPARTMENT_ACTION"
	DepartmentCompleted          PublicActivityType = "DEPARTMENT_COMPLETED"
	DepartmentCompletionReverted PublicActivityType = "DEPARTMENT_COMPLETION_REVERTED"
	AutoResolved                 PublicActivityType = "AUTO_RESOLVED"
)

type PublicActivityEvent struct {
	ID           string
	TicketID     string
	Type         PublicActivityType
	ActorID      *string
	ActorRole    string
	DepartmentID *string
	OldStatus    *TicketStatus
	NewStatus    *TicketStatus
	Summary      string
	CreatedAt    time.Time
}

func DistinctDepartments(ids []string) ([]string, error) {
	ids = slices.Clone(ids)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	if len(ids) == 0 {
		return nil, ErrDepartmentRequired
	}
	return ids, nil
}

type Replacement struct {
	Added, Removed []string
	AutoResolve    bool
}

func (t Ticket) PlanReplacement(current []DepartmentAssignment, desired []string) (Replacement, error) {
	var result Replacement
	if err := t.RequireActive(); err != nil {
		return result, err
	}
	ids, err := DistinctDepartments(desired)
	if err != nil {
		return result, err
	}
	result.AutoResolve = true
	assignments := make(map[string]DepartmentAssignment, len(current))
	for _, item := range current {
		assignments[item.DepartmentID] = item
		if !slices.Contains(ids, item.DepartmentID) {
			result.Removed = append(result.Removed, item.DepartmentID)
		}
	}
	for _, id := range ids {
		item, exists := assignments[id]
		if !exists {
			result.Added = append(result.Added, id)
		}
		result.AutoResolve = result.AutoResolve && exists && item.IsCompleted
	}
	return result, nil
}

func (t *Ticket) Resolve(now time.Time) {
	t.Status = Resolved
	t.ResolvedAt = &now
	t.UpdatedAt = now
}

var (
	ErrUnassigned         = errors.New("department is not assigned")
	ErrSeparationOfDuties = errors.New("ticket was reported by actor")
	ErrTransition         = errors.New("ticket transition forbidden")
	ErrAlreadyCompleted   = errors.New("department already completed")
	ErrNotCompleted       = errors.New("department has not completed work")
)

func (t Ticket) CheckDepartment(departmentID string, assignments []DepartmentAssignment, isReporter bool) (DepartmentAssignment, error) {
	for _, assignment := range assignments {
		if assignment.DepartmentID == departmentID {
			if isReporter {
				return DepartmentAssignment{}, ErrSeparationOfDuties
			}
			return assignment, nil
		}
	}
	return DepartmentAssignment{}, ErrUnassigned
}

func (t Ticket) RequireStatus(status TicketStatus) error {
	if err := t.RequireActive(); err != nil {
		return err
	}
	if t.Status != status {
		return ErrTransition
	}
	return nil
}

func (t *Ticket) Start(now time.Time) error  { return t.begin(Confirmed, now) }
func (t *Ticket) Resume(now time.Time) error { return t.begin(WaitingInformation, now) }

func (t *Ticket) begin(from TicketStatus, now time.Time) error {
	if err := t.RequireStatus(from); err != nil {
		return err
	}
	t.Status = InProgress
	t.UpdatedAt = now
	return nil
}

func (t Ticket) Complete(assignment *DepartmentAssignment, actor string, note *string, now time.Time) error {
	if err := t.RequireStatus(InProgress); err != nil {
		return err
	}
	if assignment.IsCompleted {
		return ErrAlreadyCompleted
	}
	assignment.IsCompleted = true
	assignment.CompletedBy = &actor
	assignment.CompletedAt = &now
	assignment.CompletionNote = note
	return nil
}

func (t Ticket) UndoCompletion(assignment *DepartmentAssignment) error {
	if err := t.RequireActive(); err != nil {
		return err
	}
	if !assignment.IsCompleted || t.Status == Confirmed {
		return ErrNotCompleted
	}
	assignment.IsCompleted = false
	assignment.CompletedBy = nil
	assignment.CompletedAt = nil
	assignment.CompletionNote = nil
	return nil
}

const DefaultResolutionSummary = "หน่วยงานที่รับผิดชอบดำเนินการเสร็จครบแล้ว"

func (t *Ticket) ResolveCompleted(assignments []DepartmentAssignment, now time.Time) bool {
	if !IsActive(t.Status) || len(assignments) == 0 {
		return false
	}
	var notes []string
	for _, assignment := range assignments {
		if !assignment.IsCompleted {
			return false
		}
		if assignment.CompletionNote != nil && strings.TrimSpace(*assignment.CompletionNote) != "" {
			notes = append(notes, assignment.Name+": "+strings.TrimSpace(*assignment.CompletionNote))
		}
	}
	summary := DefaultResolutionSummary
	if len(notes) > 0 {
		summary = strings.Join(notes, "\n")
	}
	t.ResolutionSummary = &summary
	t.Resolve(now)
	return true
}
