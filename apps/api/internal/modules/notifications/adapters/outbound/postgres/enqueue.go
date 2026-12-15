package postgres

import (
	"context"
	"errors"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/notifications/domain"
)

// These projections store only the values used in a notification. The caller's
// transaction owns the state changes and the outbox insert together.
const insertNotifications = `
INSERT INTO email_notification_logs
 (event_type, ticket_id, report_id, recipient_user_id, recipient_email, subject, body_preview, payload)
SELECT ?, ticket_id, report_id, recipient_id, email,
       '[KU Spot] ' || (? || number || ?), preview,
       data || jsonb_build_object('baseURL', ?::text, 'ctaURL', preview || ?, 'campusName', campus.name_th)
FROM snapshot
LEFT JOIN campuses campus ON campus.id = COALESCE(
 (SELECT campus_id FROM tickets WHERE id = snapshot.ticket_id),
 (SELECT campus_id FROM reports WHERE id = snapshot.report_id)
)`

const confirmationSnapshot = `
WITH snapshot AS (
 SELECT t.id AS ticket_id, p.id AS report_id, u.id AS recipient_id, u.email,
        t.ticket_number AS number, ? || '/tickets/' || t.ticket_number AS preview,
        jsonb_build_object(
          'ticketNumber', t.ticket_number, 'ticketTitle', t.title, 'status', t.status,
          'severity', t.severity, 'category', c.name, 'location', t.location_name,
          'reportNumber', p.report_number, 'reportTitle', coalesce(nullif(p.ai_generated_title, ''), p.title),
          'departments', coalesce((
            SELECT jsonb_agg(d.name ORDER BY lower(d.name), d.id)
            FROM ticket_department_assignments a JOIN departments d ON d.id = a.department_id
            WHERE a.ticket_id = t.id
          ), '[]'::jsonb)
        ) AS data
 FROM reports p JOIN tickets t ON t.id = p.ticket_id
 JOIN categories c ON c.id = t.category_id JOIN users u ON u.id = p.reporter_id
 WHERE p.id = ? AND t.id = ? AND p.status = 'CONFIRMED'
)`

const reassignmentSnapshot = `
WITH snapshot AS (
 SELECT t.id AS ticket_id, p.id AS report_id, u.id AS recipient_id, u.email,
        t.ticket_number AS number, ? || '/tickets/' || t.ticket_number AS preview,
        jsonb_build_object(
          'reportNumber', p.report_number, 'previousTicketNumber', ?::text,
          'ticketNumber', t.ticket_number, 'ticketTitle', t.title
        ) AS data
 FROM reports p JOIN tickets t ON t.id = p.ticket_id
 JOIN users u ON u.id = p.reporter_id AND u.is_active
 WHERE p.id = ? AND t.id = ? AND p.status = 'CONFIRMED'
)`

const rejectionSnapshot = `
WITH snapshot AS (
 SELECT NULL::uuid AS ticket_id, p.id AS report_id, u.id AS recipient_id, u.email,
        p.report_number AS number, ? || '/my-reports' AS preview,
        jsonb_build_object(
          'reportNumber', p.report_number, 'reportTitle', p.title, 'location', p.location_name,
          'submittedAt', p.submitted_at, 'reviewedAt', p.reviewed_at, 'reason', p.rejection_reason
        ) AS data
 FROM reports p JOIN users u ON u.id = p.reporter_id
 WHERE p.id = ? AND p.status = 'REJECTED'
)`

const threadSnapshot = `
WITH snapshot AS (
 SELECT t.id AS ticket_id, NULL::uuid AS report_id, u.id AS recipient_id, u.email,
        t.ticket_number AS number, ? || '/tickets/' || t.ticket_number AS preview,
        jsonb_build_object(
          'ticketNumber', t.ticket_number, 'ticketTitle', t.title,
          'role', m.author_role, 'authorDepartment', d.name, 'openedAt', m.created_at
        ) AS data
 FROM tickets t JOIN thread_messages m ON m.ticket_id = t.id
 LEFT JOIN departments d ON d.id = m.author_department_id
 JOIN users u ON u.is_active
 WHERE t.id = ? AND m.id = ? AND m.author_id = ? AND t.status = 'WAITING_INFORMATION'
   AND m.message_type = 'SESSION_OPENED'
   AND EXISTS (
     SELECT 1 FROM reports p WHERE p.ticket_id = t.id AND p.reporter_id = u.id AND p.status = 'CONFIRMED'
   )
)`

// Image metadata uses the same generated names and URLs as the public activity projection.
const evidenceMetadata = `jsonb_build_object(
    'id', img.id, 'fileName', img.id::text || CASE img.mime_type WHEN 'image/png' THEN '.png' ELSE '.jpg' END,
    'mimeType', img.mime_type, 'previewUrl', '/api/v1/media/activity-images/' || img.id::text,
    'departmentName', d.name
)`

const departmentActionSnapshot = `
WITH snapshot AS (
 SELECT t.id AS ticket_id, NULL::uuid AS report_id, u.id AS recipient_id, u.email,
        t.ticket_number AS number, ? || '/tickets/' || t.ticket_number AS preview,
        jsonb_build_object(
          'ticketNumber', t.ticket_number, 'ticketTitle', t.title, 'status', t.status,
          'location', t.location_name, 'departmentName', d.name,
          'activitySummary', e.summary, 'activityAt', e.created_at,
          'evidenceImages', coalesce((
            SELECT jsonb_agg(` + evidenceMetadata + ` ORDER BY img.sort_order, img.id)
            FROM activity_evidence_images img WHERE img.activity_event_id = e.id
          ), '[]'::jsonb)
        ) AS data
 FROM public_activity_events e JOIN tickets t ON t.id = e.ticket_id
 JOIN departments d ON d.id = e.department_id
 JOIN users u ON u.is_active AND EXISTS (
   SELECT 1 FROM reports p WHERE p.ticket_id = t.id AND p.reporter_id = u.id AND p.status = 'CONFIRMED'
 )
 WHERE e.id = ? AND t.id = ? AND e.type = 'DEPARTMENT_ACTION'
)`

const resolutionSnapshot = `
WITH snapshot AS (
 SELECT t.id AS ticket_id, NULL::uuid AS report_id, u.id AS recipient_id, u.email,
        t.ticket_number AS number, ? || '/tickets/' || t.ticket_number AS preview,
        jsonb_build_object(
          'ticketNumber', t.ticket_number, 'ticketTitle', t.title, 'location', t.location_name,
          'resolvedAt', t.resolved_at, 'resolutionSummary', t.resolution_summary,
          'completionNotes', coalesce((
            SELECT jsonb_agg(jsonb_build_object('name', d.name, 'note', a.completion_note) ORDER BY lower(d.name), d.id)
            FROM ticket_department_assignments a JOIN departments d ON d.id = a.department_id
            WHERE a.ticket_id = t.id AND a.is_completed AND nullif(btrim(a.completion_note), '') IS NOT NULL
          ), '[]'::jsonb),
          'evidenceImages', coalesce((
            SELECT jsonb_agg(` + evidenceMetadata + ` ORDER BY lower(d.name), d.id, img.sort_order, img.id)
            FROM ticket_department_assignments a JOIN departments d ON d.id = a.department_id
            JOIN LATERAL (
              SELECT e.id FROM public_activity_events e
              WHERE e.ticket_id = a.ticket_id AND e.department_id = a.department_id
                AND e.type = 'DEPARTMENT_COMPLETED'
              AND NOT EXISTS (
                  SELECT 1 FROM public_activity_events rev
                  WHERE rev.ticket_id = e.ticket_id AND rev.department_id = e.department_id
                    AND rev.type = 'DEPARTMENT_COMPLETION_REVERTED'
                    AND (e.activity_sequence IS NULL OR rev.activity_sequence > e.activity_sequence)
                )
              ORDER BY e.activity_sequence DESC NULLS LAST, e.created_at DESC, e.id DESC LIMIT 1
            ) completion ON true
            JOIN activity_evidence_images img ON img.activity_event_id = completion.id
            WHERE a.ticket_id = t.id AND a.is_completed
          ), '[]'::jsonb)
        ) AS data
 FROM tickets t JOIN users u ON u.is_active AND EXISTS (
   SELECT 1 FROM reports p WHERE p.ticket_id = t.id AND p.reporter_id = u.id AND p.status = 'CONFIRMED'
 )
 WHERE t.id = ? AND t.status = 'RESOLVED'
)`

func (r Repository) Enqueue(ctx context.Context, event domain.Event, base string) error {
	var query, prefix, suffix, fragment string
	args := []any{base}
	switch event.Type {
	case domain.ConfirmedNew:
		query, prefix, suffix = confirmationSnapshot, "ยืนยันรายงานและสร้างเรื่องใหม่ (", ")"
		args = append(args, event.ReportID, event.TicketID)
	case domain.ConfirmedExisting:
		query, prefix = confirmationSnapshot, "ยืนยันและผูกเรื่องรายงานของคุณเข้ากับ "
		args = append(args, event.ReportID, event.TicketID)
	case domain.EventReportReassigned:
		query, prefix = reassignmentSnapshot, "ย้ายรายงานของคุณไปยังเรื่อง "
		args = append(args, event.PreviousTicketNumber, event.ReportID, event.TicketID)
	case domain.ReportRejected:
		query, prefix, suffix = rejectionSnapshot, "รายงานของคุณไม่ได้รับการยืนยัน (", ")"
		args = append(args, event.ReportID)
	case domain.WaitingInformation:
		query, prefix, fragment = threadSnapshot, "ขอข้อมูลเพิ่มเติมสำหรับเรื่อง ", "#thread"
		args = append(args, event.TicketID, event.MessageID, event.AuthorID)
	case domain.DepartmentAction:
		query, prefix, suffix = departmentActionSnapshot, "อัปเดตความคืบหน้าการดำเนินงาน (", ")"
		args = append(args, event.ActivityID, event.TicketID)
	case domain.Resolved:
		query, prefix, suffix, fragment = resolutionSnapshot, "เรื่องของคุณได้รับการแก้ไขเรียบร้อยแล้ว (", ")", "#feedback"
		args = append(args, event.TicketID)
	default:
		return errors.New("unsupported notification event")
	}
	args = append(args, event.Type, prefix, suffix, base, fragment)
	result := r.DB.DB(ctx).Exec(query+insertNotifications, args...)
	if result.Error != nil {
		// PostgreSQL error details can contain the failing row, including its payload.
		return errors.New("could not enqueue email notification")
	}
	if result.RowsAffected != 1 && event.ReportID != "" && event.Type != domain.EventReportReassigned {
		return errors.New("notification report recipient missing")
	}
	return nil
}
