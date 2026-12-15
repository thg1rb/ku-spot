package postgres

import (
	"context"
	"encoding/json"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/analytics/domain"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

type Repository struct{ DB *database.Connection }

const metrics = `,
 confirmed_reports AS (
  SELECT r.* FROM reports r JOIN scoped_tickets t ON t.id=r.ticket_id WHERE r.status='CONFIRMED'
 ),
 scoped_feedback AS (
  SELECT f.id, f.ticket_id, f.speed_satisfied, f.quality_satisfied, f.communication_satisfied, f.overall_satisfied
  FROM feedback_submissions f JOIN scoped_tickets t ON t.id=f.ticket_id WHERE t.status='RESOLVED'
 ),
 ticket_metrics AS (
  SELECT count(*) AS total, count(*) FILTER (WHERE status <> 'RESOLVED') AS active,
   count(*) FILTER (WHERE status = 'RESOLVED') AS resolved,
   avg(extract(epoch FROM resolved_at-confirmed_at)*1000) FILTER (WHERE status='RESOLVED') AS resolution_ms,
   avg(extract(epoch FROM now()-confirmed_at)*1000) FILTER (WHERE status<>'RESOLVED') AS aging_ms
  FROM scoped_tickets
 ),
 satisfaction_counts AS (
  SELECT count(*) AS total,
   count(*) FILTER (WHERE speed_satisfied) AS speed,
   count(*) FILTER (WHERE quality_satisfied) AS quality,
   count(*) FILTER (WHERE communication_satisfied) AS communication,
   count(*) FILTER (WHERE overall_satisfied) AS overall
  FROM scoped_feedback
 ),
 reason_counts AS (
  SELECT r.dimension,r.reason_code,count(*) AS count
  FROM feedback_dissatisfaction_reasons r JOIN scoped_feedback f ON f.id=r.feedback_id
  GROUP BY r.dimension,r.reason_code
 ),
 satisfaction AS (
  SELECT jsonb_build_object(
   'count',total,'satisfiedCount',overall,'satisfactionRate',100.0*overall/NULLIF(total,0),
   'dimensions',(SELECT jsonb_object_agg(dimension,jsonb_build_object(
    'satisfiedCount',satisfied,'dissatisfiedCount',total-satisfied,
    'satisfactionRate',100.0*satisfied/NULLIF(total,0)))
    FROM (VALUES ('speed',speed),('quality',quality),('communication',communication),('overall',overall))
     AS dimensions(dimension,satisfied)),
   'dissatisfactionReasons',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'dimension',dimension,'reasonCode',reason_code,'count',count)
    ORDER BY count DESC,dimension COLLATE "C",reason_code COLLATE "C") FROM reason_counts),'[]'::jsonb)
  ) AS value FROM satisfaction_counts
 ),
 summary AS (
  SELECT jsonb_build_object(
   'ticketCount',total,'activeCount',active,'resolvedCount',resolved,
   'reportCount',(SELECT count(*) FROM confirmed_reports),
   'affectedUserCount',(SELECT count(*) FROM ticket_affected_users a JOIN scoped_tickets t ON t.id=a.ticket_id)
  ) AS value FROM ticket_metrics
 )
`

func (r Repository) Department(ctx context.Context, id string) (json.RawMessage, error) {
	query := `WITH department AS (SELECT id,name FROM departments WHERE id=?),
 scoped_tickets AS (
  SELECT t.* FROM tickets t JOIN ticket_department_assignments a ON a.ticket_id=t.id
  JOIN department d ON d.id=a.department_id
 )` + metrics + `
 SELECT jsonb_build_object('departmentId',d.id,'departmentName',d.name,
  'summary',summary.value || jsonb_build_object('avgResolutionTimeMs',ticket_metrics.resolution_ms),
  'satisfaction',satisfaction.value,
  'tickets',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'id',t.id,'ticketNumber',t.ticket_number,'title',t.title,'status',t.status,'severity',t.severity,
   'confirmedAt',t.confirmed_at,'resolvedAt',t.resolved_at,
   'confirmedReportCount',(SELECT count(*) FROM confirmed_reports p WHERE p.ticket_id=t.id)
  ) ORDER BY t.confirmed_at DESC,t.id) FROM scoped_tickets t),'[]'::jsonb))
 FROM department d CROSS JOIN summary CROSS JOIN ticket_metrics CROSS JOIN satisfaction`
	return r.query(ctx, query, id)
}

func (r Repository) Admin(ctx context.Context, days int, f domain.Filter) (json.RawMessage, error) {
	query := `WITH filters AS (
  SELECT CASE WHEN CAST(? AS integer)=0 THEN '-infinity'::timestamptz
    ELSE now() - CAST(? AS integer) * interval '24 hours' END AS cutoff,
   CAST(? AS text) AS period, lower(CAST(? AS text)) AS department_q, NULLIF(?, '')::uuid AS campus_id
 ), scoped_tickets AS (
  SELECT t.* FROM tickets t CROSS JOIN filters f WHERE t.confirmed_at >= f.cutoff AND (f.campus_id IS NULL OR t.campus_id=f.campus_id)
 )` + metrics + `,
 decided AS (
  SELECT submitted_at,reviewed_at FROM confirmed_reports
  UNION ALL
  SELECT submitted_at,reviewed_at FROM reports CROSS JOIN filters
   WHERE status='REJECTED' AND reviewed_at >= cutoff AND (filters.campus_id IS NULL OR reports.campus_id=filters.campus_id)
 ),
 first_reports AS (SELECT ticket_id,min(submitted_at) AS first_submit FROM confirmed_reports GROUP BY ticket_id),
 report_counts AS (SELECT ticket_id,count(*) AS count FROM confirmed_reports GROUP BY ticket_id),
 feedback_counts AS (SELECT ticket_id,count(*) AS count,count(*) FILTER (WHERE overall_satisfied) AS satisfied FROM scoped_feedback GROUP BY ticket_id),
 department_rows AS (
  SELECT d.id,d.name,count(t.id) AS total,count(t.id) FILTER (WHERE t.status='RESOLVED') AS resolved,
   count(t.id) FILTER (WHERE t.status<>'RESOLVED') AS active,
   avg(extract(epoch FROM t.resolved_at-t.confirmed_at)*1000) FILTER (WHERE t.status='RESOLVED') AS resolution_ms,
   100.0*sum(f.satisfied)/NULLIF(sum(f.count),0) AS satisfaction,
   COALESCE(sum(f.count),0) AS feedback_count,COALESCE(sum(p.count),0) AS reports
  FROM departments d CROSS JOIN filters params
  LEFT JOIN ticket_department_assignments a ON a.department_id=d.id
  LEFT JOIN scoped_tickets t ON t.id=a.ticket_id
  LEFT JOIN report_counts p ON p.ticket_id=t.id LEFT JOIN feedback_counts f ON f.ticket_id=t.id
  WHERE (params.campus_id IS NULL OR d.campus_id=params.campus_id)
  AND (strpos(lower(d.name),params.department_q)>0 OR strpos(lower(d.responsibility_scope),params.department_q)>0)
  GROUP BY d.id,d.name
 ),
 category_rows AS (
  SELECT c.id,c.name,count(t.id) AS tickets,COALESCE(sum(p.count),0) AS reports
  FROM categories c LEFT JOIN scoped_tickets t ON t.category_id=c.id LEFT JOIN report_counts p ON p.ticket_id=t.id
  GROUP BY c.id,c.name
 ),
 report_locations AS (
  SELECT location_id,count(*) AS reports FROM confirmed_reports GROUP BY location_id
 ),
 location_rows AS (
  SELECT l.id::text,l.name,COALESCE(p.reports,0) AS reports
   FROM campus_locations l CROSS JOIN filters f LEFT JOIN report_locations p ON p.location_id=l.id
   WHERE f.campus_id IS NULL OR l.campus_id=f.campus_id
  UNION ALL
  SELECT 'unlisted','จุดปักหมุดอื่นในวิทยาเขต',COALESCE((SELECT reports FROM report_locations WHERE location_id IS NULL),0)
 )
 SELECT jsonb_build_object(
  'campuses',COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'campusId',c.id,'name',c.name_th,
    'ticketCount',(SELECT count(*) FROM scoped_tickets t WHERE t.campus_id=c.id),
    'reportCount',(SELECT count(*) FROM confirmed_reports r WHERE r.campus_id=c.id),
    'affectedUserCount',(SELECT count(*) FROM ticket_affected_users a JOIN scoped_tickets t ON t.id=a.ticket_id WHERE t.campus_id=c.id)
  ) ORDER BY c.name_th,c.id) FROM campuses c WHERE filters.campus_id IS NULL OR filters.campus_id=c.id), '[]'::jsonb),
  'period',filters.period,'summary',summary.value,'satisfaction',satisfaction.value,
  'timeMetrics',jsonb_build_object(
   'avgReviewTimeMs',(SELECT avg(extract(epoch FROM reviewed_at-submitted_at)*1000) FROM decided),
   'avgResolutionTimeMs',ticket_metrics.resolution_ms,'avgAgingMs',ticket_metrics.aging_ms,
   'avgTotalLeadTimeMs',(SELECT avg(extract(epoch FROM t.resolved_at-p.first_submit)*1000)
    FROM scoped_tickets t JOIN first_reports p ON p.ticket_id=t.id WHERE t.status='RESOLVED')
  ),
  'breakdowns',jsonb_build_object(
   'statuses',(SELECT jsonb_agg(jsonb_build_object('status',s.value,'count',(SELECT count(*) FROM scoped_tickets WHERE status=s.value)) ORDER BY s.nr)
    FROM unnest(ARRAY['CONFIRMED','IN_PROGRESS','WAITING_INFORMATION','RESOLVED']) WITH ORDINALITY s(value,nr)),
   'severities',(SELECT jsonb_agg(jsonb_build_object('severity',s.value,'count',(SELECT count(*) FROM scoped_tickets WHERE severity=s.value)) ORDER BY s.nr)
    FROM unnest(ARRAY['CRITICAL','HIGH','MEDIUM','LOW']) WITH ORDINALITY s(value,nr)),
   'categories',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'ticketCount',tickets,'reportCount',reports) ORDER BY name,id) FROM category_rows),'[]'::jsonb),
   'locations',(SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'reportCount',reports) ORDER BY reports DESC,name,id) FROM location_rows)
  ),
  'departmentPerformance',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'departmentId',id,'departmentName',name,'ticketCount',total,'resolvedCount',resolved,'activeCount',active,
   'avgResolutionTimeMs',resolution_ms,'satisfactionRate',satisfaction,'feedbackCount',feedback_count,'reportCount',reports
  ) ORDER BY name,id) FROM department_rows),'[]'::jsonb),
  'retention',(SELECT jsonb_build_object(
   'expiredDraftCount',count(*) FILTER (WHERE status='DRAFT' AND created_at<=now()-interval '30 days'),
   'expiredCancelledCount',count(*) FILTER (WHERE status='CANCELLED' AND cancelled_at<=now()-interval '30 days')
  ) FROM reports WHERE status IN ('DRAFT','CANCELLED') AND (filters.campus_id IS NULL OR reports.campus_id=filters.campus_id))
 ) FROM filters CROSS JOIN summary CROSS JOIN satisfaction CROSS JOIN ticket_metrics`
	return r.query(ctx, query, days, days, f.Period, f.DepartmentQ, f.CampusID)
}

func (r Repository) query(ctx context.Context, query string, args ...any) (json.RawMessage, error) {
	var row string
	err := r.DB.DB(ctx).Raw(query, args...).Row().Scan(&row)
	return json.RawMessage(row), err
}
