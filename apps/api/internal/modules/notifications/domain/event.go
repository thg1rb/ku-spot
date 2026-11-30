package domain

import "encoding/json"

type EventType string

const (
	ConfirmedNew       EventType = "CONFIRMED_NEW_TICKET"
	ConfirmedExisting  EventType = "CONFIRMED_EXISTING_TICKET"
	ReportRejected     EventType = "REPORT_REJECTED"
	WaitingInformation EventType = "WAITING_INFORMATION"
	Resolved           EventType = "RESOLVED"
)

type Event struct {
	Type                                    EventType
	TicketID, ReportID, AuthorID, MessageID string
	IsInitialRequest                        bool
}

// Delivery is a committed outbox snapshot claimed for one recipient.
type Delivery struct {
	ID, RecipientEmail, Subject, BodyPreview string
	EventType                                EventType
	Payload                                  json.RawMessage
}
