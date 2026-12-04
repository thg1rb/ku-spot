package domain

import "encoding/json"

type EventType string

const (
	ConfirmedNew          EventType = "CONFIRMED_NEW_TICKET"
	ConfirmedExisting     EventType = "CONFIRMED_EXISTING_TICKET"
	EventReportReassigned EventType = "REPORT_REASSIGNED"
	ReportRejected        EventType = "REPORT_REJECTED"
	WaitingInformation    EventType = "WAITING_INFORMATION"
	DepartmentAction      EventType = "DEPARTMENT_ACTION"
	Resolved              EventType = "RESOLVED"
)

const TicketVoided = "ticket voided"

const IneligibleRecipient = "email recipient no longer eligible"

type Event struct {
	Type                                                EventType
	PreviousTicketNumber                                string
	TicketID, ReportID, AuthorID, MessageID, ActivityID string
}

// EvidenceImage identifies publicly bound activity evidence in an outbox snapshot.
type EvidenceImage struct {
	ID             string `json:"id"`
	FileName       string `json:"fileName"`
	MIMEType       string `json:"mimeType"`
	PreviewURL     string `json:"previewUrl"`
	DepartmentName string `json:"departmentName"`
}

// Delivery is a committed outbox snapshot claimed for one recipient.
type Delivery struct {
	ID, RecipientEmail, Subject, BodyPreview string
	EventType                                EventType
	Payload                                  json.RawMessage
}
