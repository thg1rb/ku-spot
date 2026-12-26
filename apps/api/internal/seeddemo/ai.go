package seeddemo

import (
	"encoding/json"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"log"
	"strings"
	"time"
)

func (s *seed) report(r Report) {
	owner := s.owner(r)
	var number, submitted, reviewed, by, cancelled any
	at := s.at(r.CreatedOffsetHours)
	if r.Status != "DRAFT" {
		number = s.number("RPT")
		submitted = s.at(r.SubmittedOffsetHours)
		at = s.at(r.SubmittedOffsetHours)
	}
	if r.ReviewedOffsetHours != 0 {
		reviewed = s.at(r.ReviewedOffsetHours)
		by = s.reviewer
		at = s.at(r.ReviewedOffsetHours)
	}
	if r.Status == "CANCELLED" {
		cancelled = s.at(r.CancelledOffsetHours)
		at = s.at(r.CancelledOffsetHours)
	}
	s.insert("reports", "id,report_number,reporter_id,status,version,description,location_id,location_name,lat,lng,requested_target_ticket_id,ticket_id,rejection_reason,reviewed_by,reviewed_at,created_at,submitted_at,updated_at,cancelled_at,title", r.ID, number, owner, r.Status, r.Version, r.Description, r.LocationID, s.location(r.LocationID), r.Latitude, r.Longitude, nullable(r.RequestedTargetTicketID), nullable(r.TicketID), nullable(r.RejectionReason), by, reviewed, s.at(r.CreatedOffsetHours), submitted, at, cancelled, r.Title)
	if by != nil {
		s.audit("REPORT", r.ID, "REPORT_"+r.Status, s.reviewer, "REVIEWER", "", at, 0)
		event := "REPORT_REJECTED"
		if r.TicketID != "" {
			event = "CONFIRMED_NEW_TICKET"
		}
		if owner != s.presenter {
			s.exec(`INSERT INTO email_notification_logs(id,event_type,ticket_id,report_id,recipient_user_id,recipient_email,subject,body_preview,status,sent_at,created_at)
 SELECT $1,$2,$3,$4,u.id,u.email,$6,coalesce('/tickets/' || t.ticket_number,'/my-reports'),'SENT',$7,$7
 FROM users u LEFT JOIN tickets t ON t.id=$3 WHERE u.id=$5`, child(r.ID, "email", 0), event, nullable(r.TicketID), r.ID, owner, "[KU Spot] "+r.Title, at)
		}
	}
	for i, name := range r.Images {
		s.photo("reports", r.ID, "", owner, name, i, s.at(r.CreatedOffsetHours))
	}
	for _, run := range r.Runs {
		s.analysis(r, run, s.at(r.SubmittedOffsetHours).Add(time.Duration(run.Version)*time.Minute))
	}
}
func (s *seed) analysis(r Report, run Analysis, at time.Time) {
	id := child(r.ID, "run", run.Version)
	if run.Status == "FAILED" {
		s.insert("ai_analysis_runs", "id,report_id,report_version,status,error_message,created_at,updated_at", id, r.ID, run.Version, run.Status, run.ErrorMessage, at, at)
		return
	}
	a := s.assess(run.Factors)
	f := run.Factors
	reason := strings.TrimSpace(run.CategoryReason)
	if reason == "" {
		reason = "จัดหมวดตามลักษณะปัญหาที่ตรวจพบ"
	}
	rationale := strings.TrimSpace(run.SeverityRationale)
	if rationale == "" {
		rationale = "ประเมินระดับความรุนแรงจากความปลอดภัย ผลกระทบ ขอบเขต และความเร่งด่วน"
	}
	s.insert("ai_analysis_runs", "id,report_id,report_version,status,is_outdated,suggested_category_id,category_confidence,category_reason,suggested_severity,severity_rationale,keywords,created_at,updated_at", id, r.ID, run.Version, run.Status, run.Version != r.Version, run.CategoryID, 92, reason, a.Level, rationale, run.Keywords, at, at)
	s.insert("ai_analysis_severity_details", "analysis_run_id,risk_score,safety_risk,operational_impact,affected_scope,urgency,safety_override_triggered,confidence", id, a.RiskScore, f[0], f[1], f[2], f[3], a.SafetyOverrideTriggered, 0.9)
	for i, dept := range run.Departments {
		s.insert("ai_analysis_recommended_departments", "analysis_run_id,department_id,rank,confidence,reason", id, dept, i+1, 0.88, reason)
	}
}
func (s *seed) reevaluate(t Ticket) {
	var trigger string
	for _, r := range s.Reports {
		if r.TicketID == t.ID {
			trigger = r.ID
		}
	}
	f := t.ReevaluationFactors
	a := s.assess(f)
	s.insert("ticket_ai_reevaluations", `id,ticket_id,triggered_by_report_id,ticket_revision,status,suggested_title,suggested_summary,suggested_severity,recommended_department_ids,rationale,created_at,
 suggested_safety_risk,suggested_operational_impact,suggested_affected_scope,suggested_urgency,suggested_risk_score,suggested_safety_override_triggered`,
		child(t.ID, "reevaluation", 1), t.ID, trigger, 1, "COMPLETED", t.Title, t.Summary, a.Level, s.json([]string{t.Assignments[0].DepartmentID}), "พบรายงานเพิ่มเติมในจุดเดียวกัน ควรเร่งตรวจสอบ", s.at(-24), f[0], f[1], f[2], f[3], a.RiskScore, a.SafetyOverrideTriggered)
}
func (s *seed) enrich(client *ai.Client) {
	checked := false
	ready := func() bool {
		if !checked {
			if err := client.Check(s.ctx); err != nil {
				log.Printf("AI unavailable, using offline data: %v", err)
				return false
			}
			checked = true
		}
		return true
	}
	before := s.embeddings
	for _, r := range s.Reports {
		for _, run := range r.Runs {
			if run.Status != "COMPLETED" || run.Version != r.Version {
				continue
			}
			if !s.embedReport(client, ready, r, run) {
				return
			}
		}
	}
	s.embedActive(client, s.embeddings > before, ready)
}
func (s *seed) embedReport(client *ai.Client, ready func() bool, r Report, run Analysis) bool {
	id := child(r.ID, "run", run.Version)
	if !s.existsAI("SELECT EXISTS(SELECT 1 FROM ai_analysis_runs WHERE id=$1 AND NOT is_outdated AND status='COMPLETED' AND embedding_values IS NULL)", id) {
		return s.err == nil
	}
	if !ready() {
		return false
	}
	result, err := client.Analyze(s.ctx, ai.AnalyzeRequest{Domain: "campus_facilities", Language: "th", Tasks: []string{"embed"}, Item: ai.AnalyzeItemInput{Title: r.Title, Description: r.Description, Location: &ai.RephraseLocation{Name: s.location(r.LocationID), Latitude: &r.Latitude, Longitude: &r.Longitude}}})
	keywords := mergeKeywords(run.Keywords)
	s.exec("UPDATE ai_analysis_runs SET keywords=$1 WHERE id=$2 AND NOT is_outdated", keywords, id)
	e := result.Embedding
	if err != nil || e == nil || e.Dimensions <= 0 || len(e.Values) != e.Dimensions {
		log.Printf("AI report %s missing embedding: %v", r.ID, err)
		return true
	}
	s.exec(`UPDATE ai_analysis_runs SET embedding_model=$1,embedding_dimensions=$2,embedding_text_version=$3,embedding_values=$4 WHERE id=$5 AND NOT is_outdated`, e.Model, e.Dimensions, e.TextVersion, e.Values, id)
	s.embeddings++
	return s.err == nil
}
func (s *seed) existsAI(query, id string) bool {
	var found bool
	if s.err == nil {
		s.err = s.tx.QueryRowContext(s.ctx, query, id).Scan(&found)
	}
	return found
}
func (s *seed) embedActive(client *ai.Client, refresh bool, ready func() bool) {
	for _, t := range s.Tickets {
		if t.Status == "RESOLVED" {
			continue
		}
		if !refresh && s.existsAI("SELECT EXISTS(SELECT 1 FROM ticket_embeddings WHERE ticket_id=$1)", t.ID) {
			continue
		}
		if s.err != nil || !ready() {
			return
		}
		req, keywords, err := s.ticketInput(t)
		if err != nil {
			s.err = err
			return
		}
		result, err := client.EmbedTicket(s.ctx, req)
		e := result.BlendedEmbedding
		if err != nil || e.Dimensions <= 0 || len(e.Values) != e.Dimensions {
			log.Printf("AI ticket %s missing embedding: %v", t.ID, err)
			continue
		}
		s.exec(`INSERT INTO ticket_embeddings(ticket_id,embedding_model,embedding_dimensions,embedding_text_version,embedding_values,keywords,updated_at)
 VALUES($1,$2,$3,$4,$5,$6,now()) ON CONFLICT(ticket_id) DO UPDATE SET embedding_model=$2,embedding_dimensions=$3,embedding_text_version=$4,embedding_values=$5,keywords=$6,updated_at=now()`, t.ID, e.Model, e.Dimensions, e.TextVersion, e.Values, keywords)
		s.embeddings++
	}
}

func mergeKeywords(groups ...[]string) []string {
	seen := make(map[string]bool)
	words := []string{}
	for _, group := range groups {
		for _, word := range group {
			word = strings.ToLower(strings.TrimSpace(word))
			if word != "" && !seen[word] {
				seen[word] = true
				words = append(words, word)
			}
		}
	}
	return words
}

func (s *seed) ticketInput(t Ticket) (ai.EmbedTicketRequest, []string, error) {
	location := s.location(t.LocationID)
	var category string
	req := ai.EmbedTicketRequest{Domain: "campus_facilities", Title: t.Title, Description: t.Summary, LocationName: &location, CategoryName: &category, SummaryWeight: 1}
	if s.err != nil {
		return req, nil, s.err
	}
	if err := s.tx.QueryRowContext(s.ctx, "SELECT name FROM categories WHERE id=$1", t.CategoryID).Scan(&category); err != nil {
		return req, nil, err
	}
	rows, err := s.tx.QueryContext(s.ctx, `SELECT to_json(a.keywords),coalesce(a.embedding_model,''),coalesce(a.embedding_dimensions,0),coalesce(a.embedding_text_version,''),to_json(a.embedding_values) FROM reports r
	JOIN ai_analysis_runs a ON a.report_id=r.id AND a.report_version=r.version
	WHERE r.ticket_id=$1 AND r.status='CONFIRMED' AND a.status='COMPLETED' AND NOT a.is_outdated ORDER BY r.id`, t.ID)
	if err != nil {
		return req, nil, err
	}
	defer rows.Close()
	var all []string
	for rows.Next() {
		var raw, vector []byte
		var meta ai.EmbeddingIdentity
		if err := rows.Scan(&raw, &meta.Model, &meta.Dimensions, &meta.TextVersion, &vector); err != nil {
			return req, nil, err
		}
		var words []string
		if err := json.Unmarshal(raw, &words); err != nil {
			return req, nil, err
		}
		all = append(all, words...)
		if len(vector) == 0 || (req.ReportEmbeddingMeta != nil && *req.ReportEmbeddingMeta != meta) {
			continue
		}
		var values []float64
		if err := json.Unmarshal(vector, &values); err != nil {
			return req, nil, err
		}
		req.ReportEmbeddingMeta = &meta
		req.ReportEmbeddings = append(req.ReportEmbeddings, values)
		req.SummaryWeight, req.ReportsWeight = 0.6, 0.4
	}
	return req, mergeKeywords(all), rows.Err()
}
