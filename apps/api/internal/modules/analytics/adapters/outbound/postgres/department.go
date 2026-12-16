package postgres

import (
	"context"
	"encoding/json"
)

func (r Repository) Department(ctx context.Context, id string, days int, period string) (json.RawMessage, error) {
	return r.query(ctx, departmentQuery, id, days, period)
}

const departmentQuery = `WITH department AS (SELECT id,name,campus_id FROM departments WHERE id=?),
 params AS (SELECT CAST(? AS integer) AS days, CAST(? AS text) AS period),
 filters AS (
  SELECT period, CASE WHEN days=0 THEN '-infinity'::timestamptz ELSE now()-days*interval '24 hours' END AS cutoff,
   CASE WHEN days=0 THEN 'month' ELSE 'day' END AS bucket_unit,
   CASE WHEN days=0 THEN interval '1 month' ELSE interval '1 day' END AS bucket_step
  FROM params
 ),
 department_tickets AS (
  SELECT t.id,t.ticket_number,t.title,t.status,t.severity,t.category_id,t.location_name,t.confirmed_at,t.resolved_at,
   a.is_completed,a.completed_at
  FROM department d JOIN ticket_department_assignments a ON a.department_id=d.id JOIN tickets t ON t.id=a.ticket_id
 ),
 scoped_tickets AS (
  SELECT t.* FROM department_tickets t CROSS JOIN filters f WHERE t.confirmed_at>=f.cutoff AND t.confirmed_at<=now()
 )` + metrics + `,
 report_counts AS (
  SELECT ticket_id,count(*) AS count,min(submitted_at) AS first_submit FROM confirmed_reports GROUP BY ticket_id
 ),
 affected_counts AS (
  SELECT a.ticket_id,count(*) AS count FROM ticket_affected_users a JOIN scoped_tickets t ON t.id=a.ticket_id
  GROUP BY a.ticket_id
 ),
 work_metrics AS (
  SELECT count(*) FILTER (WHERE status<>'RESOLVED' AND NOT is_completed) AS pending,
   count(*) FILTER (WHERE status<>'RESOLVED' AND is_completed) AS waiting,
   avg(extract(epoch FROM completed_at-confirmed_at)*1000) FILTER (WHERE is_completed) AS completion_ms,
   avg(extract(epoch FROM resolved_at-first_submit)*1000) FILTER (WHERE status='RESOLVED') AS lead_ms
  FROM scoped_tickets t LEFT JOIN report_counts p ON p.ticket_id=t.id
 ),
 status_rows AS (SELECT status,count(*) AS count FROM scoped_tickets GROUP BY status),
 severity_rows AS (
  SELECT severity,count(*) AS count,count(*) FILTER (WHERE status<>'RESOLVED') AS active,
   count(*) FILTER (WHERE status='RESOLVED') AS resolved
  FROM scoped_tickets GROUP BY severity
 ),
 category_rows AS (
  SELECT c.id,c.name,count(*) AS tickets,COALESCE(sum(p.count),0) AS reports
  FROM scoped_tickets t JOIN categories c ON c.id=t.category_id LEFT JOIN report_counts p ON p.ticket_id=t.id
  GROUP BY c.id,c.name
 ),
 report_locations AS (SELECT location_id,count(*) AS reports FROM confirmed_reports GROUP BY location_id),
 location_rows AS (
  SELECT l.id::text,l.name,COALESCE(p.reports,0) AS reports
  FROM campus_locations l JOIN department d ON d.campus_id=l.campus_id LEFT JOIN report_locations p ON p.location_id=l.id
  UNION ALL
  SELECT 'unlisted','จุดปักหมุดอื่นในวิทยาเขต',COALESCE((SELECT reports FROM report_locations WHERE location_id IS NULL),0)
 ),
 events AS (
  SELECT confirmed_at AS event_at,true AS intake FROM department_tickets
  UNION ALL
  SELECT resolved_at,false FROM department_tickets WHERE status='RESOLVED'
 ),
 event_counts AS (
  SELECT date_trunc(f.bucket_unit,e.event_at AT TIME ZONE 'Asia/Bangkok') AS bucket,
   count(*) FILTER (WHERE intake) AS confirmed,count(*) FILTER (WHERE NOT intake) AS resolved
  FROM events e CROSS JOIN filters f WHERE e.event_at>=f.cutoff AND e.event_at<=now() GROUP BY 1
 ),
 trend_rows AS (
  SELECT b.bucket,COALESCE(e.confirmed,0) AS confirmed,COALESCE(e.resolved,0) AS resolved
  FROM filters f
  CROSS JOIN LATERAL generate_series(
   CASE WHEN f.period='all' THEN (SELECT min(bucket) FROM event_counts)
    ELSE date_trunc(f.bucket_unit,f.cutoff AT TIME ZONE 'Asia/Bangkok') END,
   date_trunc(f.bucket_unit,now() AT TIME ZONE 'Asia/Bangkok'),f.bucket_step
  ) AS b(bucket)
  LEFT JOIN event_counts e ON e.bucket=b.bucket
 )
 SELECT jsonb_build_object('departmentId',d.id,'departmentName',d.name,'period',f.period,
  'summary',summary.value || jsonb_build_object('avgResolutionTimeMs',tm.resolution_ms,
   'pendingMyDepartmentCount',w.pending,'waitingOtherDepartmentsCount',w.waiting),
  'timeMetrics',jsonb_build_object('avgResolutionTimeMs',tm.resolution_ms,'avgAgingMs',tm.aging_ms,
   'avgTotalLeadTimeMs',w.lead_ms,'avgDepartmentCompletionTimeMs',w.completion_ms),
  'satisfaction',satisfaction.value,
  'breakdowns',jsonb_build_object(
   'statuses',(SELECT jsonb_agg(jsonb_build_object('status',s.value,'count',COALESCE(r.count,0)) ORDER BY s.nr)
    FROM unnest(ARRAY['CONFIRMED','IN_PROGRESS','WAITING_INFORMATION','RESOLVED']) WITH ORDINALITY s(value,nr)
    LEFT JOIN status_rows r ON r.status=s.value),
   'severities',(SELECT jsonb_agg(jsonb_build_object('severity',s.value,'count',COALESCE(r.count,0),
    'activeCount',COALESCE(r.active,0),'resolvedCount',COALESCE(r.resolved,0)) ORDER BY s.nr)
    FROM unnest(ARRAY['CRITICAL','HIGH','MEDIUM','LOW']) WITH ORDINALITY s(value,nr)
    LEFT JOIN severity_rows r ON r.severity=s.value),
   'categories',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'ticketCount',tickets,
    'reportCount',reports) ORDER BY name,id) FROM category_rows),'[]'::jsonb),
   'locations',(SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'reportCount',reports)
    ORDER BY reports DESC,name,id) FROM location_rows)),
  'trend',COALESCE((SELECT jsonb_agg(jsonb_build_object('bucketStart',bucket::date,
   'confirmedCount',confirmed,'resolvedCount',resolved) ORDER BY bucket) FROM trend_rows),'[]'::jsonb),
  'tickets',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'id',t.id,'ticketNumber',t.ticket_number,'title',t.title,'status',t.status,'severity',t.severity,
   'categoryName',c.name,'locationName',t.location_name,'myDepartmentCompleted',t.is_completed,
   'confirmedAt',t.confirmed_at,'resolvedAt',t.resolved_at,
   'confirmedReportCount',COALESCE(p.count,0),'affectedUserCount',COALESCE(a.count,0),
   'agingMs',CASE WHEN t.status<>'RESOLVED' THEN extract(epoch FROM now()-t.confirmed_at)*1000 END,
   'resolutionTimeMs',extract(epoch FROM t.resolved_at-t.confirmed_at)*1000
  ) ORDER BY t.confirmed_at DESC,t.id)
   FROM scoped_tickets t JOIN categories c ON c.id=t.category_id
   LEFT JOIN report_counts p ON p.ticket_id=t.id LEFT JOIN affected_counts a ON a.ticket_id=t.id),'[]'::jsonb))
 FROM department d CROSS JOIN filters f CROSS JOIN summary CROSS JOIN ticket_metrics tm
 CROSS JOIN satisfaction CROSS JOIN work_metrics w`
