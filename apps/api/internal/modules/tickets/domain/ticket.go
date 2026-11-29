package domain

import (
	"errors"
	"slices"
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
	ID                   string
	TicketNumber         string
	Title                string
	Summary              string
	Status               TicketStatus
	CategoryID           string
	Severity             Severity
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
	TicketConfirmed     PublicActivityType = "TICKET_CONFIRMED"
	ReportAttached      PublicActivityType = "REPORT_ATTACHED"
	StatusChanged       PublicActivityType = "STATUS_CHANGED"
	DepartmentAdded     PublicActivityType = "DEPARTMENT_ADDED"
	DepartmentRemoved   PublicActivityType = "DEPARTMENT_REMOVED"
	DepartmentAction    PublicActivityType = "DEPARTMENT_ACTION"
	DepartmentCompleted PublicActivityType = "DEPARTMENT_COMPLETED"
	AutoResolved        PublicActivityType = "AUTO_RESOLVED"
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
