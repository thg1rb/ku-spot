package seeddemo

import "errors"

func (s *seed) clean() error {
	for _, q := range []string{
		"CREATE TEMP TABLE demo_users ON COMMIT DROP AS SELECT id FROM users WHERE id::text LIKE 'd3a00000-0000-4000-8000-%' FOR UPDATE",
		"CREATE TEMP TABLE demo_reports ON COMMIT DROP AS SELECT id,ticket_id FROM reports WHERE id::text LIKE 'd3a00000-0000-4000-8000-%' OR reporter_id IN (SELECT id FROM demo_users) FOR UPDATE",
		"CREATE TEMP TABLE demo_tickets ON COMMIT DROP AS SELECT id FROM tickets WHERE id::text LIKE 'd3a00000-0000-4000-8000-%' OR confirmed_by IN (SELECT id FROM demo_users) OR id IN (SELECT ticket_id FROM demo_reports) FOR UPDATE",
	} {
		s.exec(q)
	}
	if s.err != nil {
		return s.err
	}
	var protected bool
	if err := s.tx.QueryRowContext(s.ctx, `SELECT EXISTS(SELECT FROM sessions WHERE user_id IN (SELECT id FROM demo_users)) OR EXISTS(SELECT FROM reports WHERE ticket_id IN (SELECT id FROM demo_tickets) AND id NOT IN (SELECT id FROM demo_reports))`).Scan(&protected); err != nil {
		return err
	}
	if protected {
		return errors.New("cleanup blocked by protected session or independent confirmed report")
	}
	const reports = " IN (SELECT id FROM demo_reports)"
	const tickets = " IN (SELECT id FROM demo_tickets)"
	const users = " IN (SELECT id FROM demo_users)"
	const activities = " IN (SELECT id FROM public_activity_events WHERE ticket_id" + tickets + ")"
	const runs = " IN (SELECT id FROM ai_analysis_runs WHERE report_id" + reports + ")"
	rows, err := s.tx.QueryContext(s.ctx, `SELECT storage_key FROM report_images WHERE storage_key LIKE 'demo/%' OR report_id`+reports+`
 UNION SELECT storage_key FROM activity_evidence_images WHERE storage_key LIKE 'demo/%' OR activity_event_id`+activities+`
 UNION SELECT storage_key FROM thread_message_images WHERE storage_key LIKE 'demo/%' OR ticket_id`+tickets)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return err
		}
		s.keys[key] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, q := range []string{
		"DELETE FROM audit_logs WHERE entity_id" + tickets + " OR entity_id" + reports + " OR entity_id" + users + " OR actor_user_id" + users + " OR entity_id" + runs,
		"DELETE FROM email_notification_logs WHERE ticket_id" + tickets + " OR report_id" + reports + " OR recipient_user_id" + users,
		"DELETE FROM feedback_submissions WHERE ticket_id" + tickets + " OR reporter_id" + users,
		"DELETE FROM thread_message_images WHERE ticket_id" + tickets + " OR storage_key LIKE 'demo/%'",
		"DELETE FROM thread_messages WHERE ticket_id" + tickets,
		"DELETE FROM activity_evidence_images WHERE activity_event_id" + activities + " OR storage_key LIKE 'demo/%'",
		"DELETE FROM public_activity_events WHERE ticket_id" + tickets,
		"DELETE FROM ticket_ai_reevaluations WHERE ticket_id" + tickets + " OR triggered_by_report_id" + reports,
		"DELETE FROM ticket_embeddings WHERE ticket_id" + tickets,
		"DELETE FROM ai_analysis_runs WHERE report_id" + reports,
		"DELETE FROM ticket_affected_users WHERE ticket_id" + tickets + " OR user_id" + users,
		"DELETE FROM ticket_department_assignments WHERE ticket_id" + tickets,
		"DELETE FROM report_images WHERE report_id" + reports + " OR storage_key LIKE 'demo/%'",
		"UPDATE reports SET requested_target_ticket_id=NULL WHERE requested_target_ticket_id" + tickets,
		"DELETE FROM reports WHERE id" + reports,
		"DELETE FROM tickets WHERE id" + tickets,
		"DELETE FROM users WHERE id" + users,
	} {
		s.exec(q)
	}
	return s.err
}
