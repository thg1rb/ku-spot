package domain

type EventType string

const (
	ConfirmedNew       EventType = "CONFIRMED_NEW_TICKET"
	ConfirmedExisting  EventType = "CONFIRMED_EXISTING_TICKET"
	WaitingInformation EventType = "WAITING_INFORMATION"
	Resolved           EventType = "RESOLVED"
)

type Event struct {
	Type               EventType
	TicketID, ReportID string
}

func (e Event) Subject() string {
	var subject string
	switch e.Type {
	case ConfirmedNew:
		subject = "ยืนยันเรื่องจากรายงานของคุณ"
	case ConfirmedExisting:
		subject = "เพิ่มรายงานของคุณในเรื่องที่มีอยู่"
	case WaitingInformation:
		subject = "ขอข้อมูลเพิ่มเติมเกี่ยวกับเรื่องของคุณ"
	case Resolved:
		subject = "เรื่องของคุณได้รับการแก้ไขแล้ว"
	}
	return "[KU Spot] " + subject
}
