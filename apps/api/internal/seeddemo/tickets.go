package seeddemo

import (
	"encoding/json"
	"fmt"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	"github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
	"time"
)

func (s *seed) assess(f Factors) domain.SeverityAssessment {
	a, err := domain.ComputeSeverity(domain.SeverityFactors{SafetyRisk: f[0], OperationalImpact: f[1], AffectedScope: f[2], Urgency: f[3]}, domain.DefaultSeverityPolicy())
	if err != nil && s.err == nil {
		s.err = err
	}
	return a
}
func (s *seed) json(v any) string {
	b, err := json.Marshal(v)
	if err != nil && s.err == nil {
		s.err = err
	}
	return string(b)
}
func (s *seed) ticketUpdatedAt(t Ticket, confirmed time.Time) time.Time {
	updated := confirmed
	switch t.Status {
	case "RESOLVED":
		updated = s.at(t.ResolvedOffsetHours)
	case "WAITING_INFORMATION":
		updated = s.at(t.WaitingOffsetHours)
	case "IN_PROGRESS":
		updated = confirmed.Add(time.Minute)
		for _, assignment := range t.Assignments {
			if assignment.Action != "" && s.at(assignment.ActionOffsetHours).After(updated) {
				updated = s.at(assignment.ActionOffsetHours)
			}
			if assignment.CompletedOffsetHours != 0 && s.at(assignment.CompletedOffsetHours).After(updated) {
				updated = s.at(assignment.CompletedOffsetHours)
			}
		}
	}
	return updated
}

func (s *seed) ticket(t Ticket) {
	a := s.assess(t.Factors)
	confirmed := s.at(t.ConfirmedOffsetHours)
	updated := s.ticketUpdatedAt(t, confirmed)
	var resolved any
	if t.Status == "RESOLVED" {
		resolved = s.at(t.ResolvedOffsetHours)
	}
	revision := 0
	if t.ReevaluationFactors != (Factors{}) {
		revision = 1
	}
	s.insert("tickets", `id,ticket_number,title,summary,status,category_id,severity,location_id,location_name,lat,lng,confirmed_by,confirmed_at,reevaluation_revision,resolved_at,resolution_summary,created_at,updated_at,
 safety_risk,operational_impact,affected_scope,urgency,risk_score,safety_override_triggered,severity_policy_snapshot`,
		t.ID, s.number("TKT"), t.Title, t.Summary, t.Status, t.CategoryID, a.Level, t.LocationID, s.location(t.LocationID), t.Latitude, t.Longitude, s.reviewer, confirmed, revision, resolved, nullable(t.ResolutionSummary), confirmed, updated,
		t.Factors[0], t.Factors[1], t.Factors[2], t.Factors[3], a.RiskScore, a.SafetyOverrideTriggered, s.json(a.ScoringPolicy()))
	s.event(t, "TICKET_CONFIRMED", t.Title, "", "CONFIRMED", "", "", confirmed, 0)
	if t.Status != "CONFIRMED" {
		s.event(t, "STATUS_CHANGED", "เริ่มดำเนินการ", "CONFIRMED", "IN_PROGRESS", t.Assignments[0].DepartmentID, "", confirmed.Add(time.Minute), 0)
	}
	s.assign(t, confirmed)

	if t.Status == "WAITING_INFORMATION" {
		s.event(t, "STATUS_CHANGED", "ขอข้อมูลเพิ่มเติม", "IN_PROGRESS", t.Status, t.Assignments[0].DepartmentID, "", s.at(t.WaitingOffsetHours), 0)
		s.thread(t)
	}
	if t.Status == "RESOLVED" {
		s.event(t, "AUTO_RESOLVED", t.ResolutionSummary, "IN_PROGRESS", "RESOLVED", "", "", s.at(t.ResolvedOffsetHours), 0)
	}
	if t.Feedback != nil {
		f := t.Feedback
		id := child(t.ID, "feedback", 0)
		at := s.at(t.ResolvedOffsetHours).Add(time.Hour)
		s.insert("feedback_submissions", "id,ticket_id,reporter_id,comment,speed_satisfied,quality_satisfied,communication_satisfied,overall_satisfied,created_at,updated_at", id, t.ID, s.owners[t.ID], f.Comment, f.Speed, f.Quality, f.Communication, f.Overall, at, at)
		for dim, codes := range f.Reasons {
			for _, code := range codes {
				s.insert("feedback_dissatisfaction_reasons", "feedback_id,dimension,reason_code", id, dim, code)
			}
		}
	}
}
func (s *seed) event(t Ticket, kind, summary, old, next, dept, image string, at time.Time, index int) {
	id := child(t.ID, kind+next, index)
	actor, role := s.staff[dept], "DEPARTMENT_STAFF"
	switch kind {
	case "AUTO_RESOLVED":
		role = "SYSTEM"
	case "TICKET_CONFIRMED":
		actor = s.reviewer
		role = "REVIEWER"
	}
	evidence := []media.PublicEvidenceImage{}
	if image != "" {
		img := child(id, "activity", 0)
		evidence = append(evidence, media.PublicEvidenceImage{ID: img, FileName: image, MIMEType: "image/jpeg", SizeBytes: len(s.photos[image]), PreviewURL: media.ActivityPreviewURL(img)})
	}
	s.insert("public_activity_events", "id,ticket_id,type,actor_id,actor_role,department_id,old_status,new_status,summary,evidence_images,created_at", id, t.ID, kind, nullable(actor), role, nullable(dept), nullable(old), nullable(next), summary, s.json(evidence), at)
	if image != "" {
		s.photo("activity", id, t.ID, actor, image, 0, at)
	}
	if role != "SYSTEM" {
		s.audit("TICKET", t.ID, kind+next, actor, role, dept, at, index)
	}
}
func (s *seed) audit(entity, id, action, actor, role, dept string, at time.Time, index int) {
	s.insert("audit_logs", "id,entity_type,entity_id,action,actor_type,actor_user_id,actor_roles,department_id,created_at,campus_id", child(id, "audit"+action, index), entity, id, action, "USER", actor, s.json([]string{role}), nullable(dept), at, campus)
}
func (s *seed) thread(t Ticket) {
	dep := t.Assignments[0].DepartmentID
	for i, body := range []string{"", t.Question, t.Reply} {
		if i == 2 && body == "" {
			break
		}
		author, role, kind := s.staff[dep], "DEPARTMENT_STAFF", "USER_MESSAGE"
		if i == 0 {
			kind = "SESSION_OPENED"
		}
		if i == 2 {
			author = s.owners[t.ID]
			role = "REPORTER"
			dep = ""
		}
		id := child(t.ID, "message", i)
		at := s.at(t.WaitingOffsetHours + i)
		s.insert("thread_messages", "id,ticket_id,author_id,author_role,author_department_id,body,created_at,message_type", id, t.ID, author, role, nullable(dep), body, at, kind)
		if i == 2 && t.Image != "" {
			s.photo("threads", id, t.ID, author, t.Image, 0, at)
		}
	}
}
func (s *seed) photo(kind, parent, ticket, actor, name string, n int, at time.Time) {
	if s.err != nil {
		return
	}
	id := child(parent, kind, n)
	key := "demo/" + kind + "/" + id + ".jpg"
	data := s.photos[name]
	if len(data) == 0 {
		s.err = fmt.Errorf("missing photo %s", name)
		return
	}
	if err := s.upload(key, data); err != nil {
		s.err = err
		return
	}
	delete(s.keys, key)

	args := []any{id, parent, actor, key, name, "image/jpeg", len(data), n, at}
	cols := "uploaded_by,storage_key,file_name,mime_type,size_bytes,sort_order,created_at"
	switch kind {
	case "reports":
		s.insert("report_images", "id,report_id,"+cols, args...)
	case "activity":
		s.insert("activity_evidence_images", "id,activity_event_id,"+cols, args...)
	case "threads":
		s.insert("thread_message_images", "id,thread_message_id,"+cols+",ticket_id", append(args, ticket)...)
	}
}
func (s *seed) assign(t Ticket, confirmed time.Time) {
	for i, d := range t.Assignments {
		var by, at any
		if d.CompletedOffsetHours != 0 {
			by = s.staff[d.DepartmentID]
			at = s.at(d.CompletedOffsetHours)
		}
		s.insert("ticket_department_assignments", "ticket_id,department_id,assigned_by,assigned_at,is_completed,completed_by,completed_at,completion_note", t.ID, d.DepartmentID, s.reviewer, confirmed, by != nil, by, at, nullable(d.CompletionNote))
		if d.Action != "" {
			s.event(t, "DEPARTMENT_ACTION", d.Action, "", "", d.DepartmentID, "", s.at(d.ActionOffsetHours), i)
		}
		if by != nil {
			s.event(t, "DEPARTMENT_COMPLETED", d.CompletionNote, "", "", d.DepartmentID, d.Image, s.at(d.CompletedOffsetHours), i)
		}
	}
}
