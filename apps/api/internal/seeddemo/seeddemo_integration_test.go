package seeddemo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/numbering"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
)

type fixture struct {
	t      *testing.T
	db     *sql.DB
	store  *storage.MemoryStore
	dsn    string
	client *ai.Client
}

func newFixture(t *testing.T) *fixture {
	raw := os.Getenv("KU_SPOT_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("set KU_SPOT_TEST_DATABASE_URL")
	}
	if err := ValidateHost(raw, false); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	root, err := sql.Open("pgx", raw)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Close(); err != nil {
			t.Error(err)
		}
	})
	schema := "seed_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = root.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := root.ExecContext(context.WithoutCancel(ctx), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	cmd := exec.CommandContext(ctx, "make", "migrate")
	cmd.Dir = "../../../.."
	cmd.Env = append(os.Environ(), "MIGRATION_DATABASE_URL="+u.String())
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	db, err := sql.Open("pgx", u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	return &fixture{t: t, db: db, store: storage.NewMemory(), dsn: u.String()}
}
func TestSeedPostgres(t *testing.T) {
	f := newFixture(t)
	ctx, db := t.Context(), f.db
	store := f.store
	for _, opts := range []Options{{}, {}, {Reset: true}, {CleanOnly: true}} {
		opts.Dataset = datasetPath
		opts.ImagesDir = imagesPath
		if err := Run(ctx, db, store, nil, opts); err != nil {
			t.Fatal(err)
		}
		if !opts.CleanOnly {
			f.check(`count(*)>0 AND bool_and(subject LIKE '[KU Spot] %' AND body_preview=coalesce('/tickets/'||ticket_number,'/my-reports')) FROM email_notification_logs LEFT JOIN tickets ON tickets.id=ticket_id`)
			f.check(`count(*)=0 FROM tickets t WHERE updated_at < confirmed_at OR updated_at < resolved_at OR updated_at < (SELECT max(created_at) FROM public_activity_events WHERE ticket_id=t.id)`)
		}
		for table, want := range map[string]int{"tickets": 18, "reports": 30, "users": 12} {
			if opts.CleanOnly {
				want = 0
			}
			var got int
			if err := db.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&got); err != nil {
				t.Fatal(err)
			}
			if got != want {
				t.Fatalf("%s got %d want %d", table, got, want)
			}
		}
	}
}

func (f *fixture) run(o Options) error {
	o.Dataset, o.ImagesDir = datasetPath, imagesPath
	return Run(f.t.Context(), f.db, f.store, f.client, o)
}
func (f *fixture) must(err error) {
	f.t.Helper()
	if err != nil {
		f.t.Fatal(err)
	}
}
func (f *fixture) exec(q string, args ...any) {
	f.t.Helper()
	_, err := f.db.ExecContext(f.t.Context(), q, args...)
	f.must(err)
}
func (f *fixture) value(q string, args ...any) string {
	f.t.Helper()
	var v string
	f.must(f.db.QueryRowContext(f.t.Context(), q, args...).Scan(&v))
	return v
}
func (f *fixture) check(q string, args ...any) {
	f.t.Helper()
	var ok bool
	f.must(f.db.QueryRowContext(f.t.Context(), "SELECT "+q, args...).Scan(&ok))
	if !ok {
		f.t.Fatal(q)
	}
}
func (f *fixture) user(name string) string {
	id := uuid.NewString()
	f.exec(`WITH account AS (INSERT INTO users(id,auth_provider,provider_subject_id,username,real_name,email,email_verified,hosted_domain,campus_id)
 VALUES($1,'GOOGLE',$2,$2,$2,$3,true,'ku.th',$4) RETURNING id) INSERT INTO user_roles(user_id,role) SELECT id,'REPORTER' FROM account`, id, name, name+".demo@ku.th", campus)

	f.exec("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')", id, uuid.NewString())
	return id
}
func (f *fixture) next(kind string) string {
	conn, err := database.Open(f.dsn)
	f.must(err)
	defer func() {
		if err := conn.Close(); err != nil {
			f.t.Error(err)
		}
	}()
	var now time.Time
	f.must(f.db.QueryRowContext(f.t.Context(), "SELECT now()").Scan(&now))
	svc, err := numbering.New(conn, func() time.Time { return now })
	f.must(err)
	number, err := svc.NextNumber(f.t.Context(), kind)
	f.must(err)
	return number
}
func (f *fixture) ticket() string {
	id := uuid.NewString()
	f.exec(`INSERT INTO tickets(id,ticket_number,title,summary,category_id,severity,location_id,location_name,lat,lng,confirmed_by,
 safety_risk,operational_impact,affected_scope,urgency,risk_score,severity_policy_snapshot)
 SELECT $1,$2,title,summary,category_id,severity,location_id,location_name,lat,lng,confirmed_by,
 safety_risk,operational_impact,affected_scope,urgency,risk_score,severity_policy_snapshot FROM tickets LIMIT 1`, id, f.next("TKT"))
	return id
}
func (f *fixture) report(owner, ticket string) string {
	id := uuid.NewString()
	f.exec(`INSERT INTO reports(id,report_number,reporter_id,status,description,location_id,location_name,lat,lng,ticket_id,reviewed_by,reviewed_at,submitted_at,title)
 SELECT $1,$2,$3,'CONFIRMED',summary,location_id,location_name,lat,lng,id,confirmed_by,now(),now(),title FROM tickets WHERE id=$4`, id, f.next("RPT"), owner, ticket)
	return id
}
func TestSeedSequences(t *testing.T) {
	f := newFixture(t)
	f.must(f.run(Options{}))
	ticket := f.ticket()
	report := f.report(f.user("independent"), ticket)
	f.check("(SELECT ticket_number FROM tickets WHERE id=$1) > (SELECT max(ticket_number) FROM tickets WHERE id<>$1)", ticket)
	f.check("(SELECT report_number FROM reports WHERE id=$1) > (SELECT max(report_number) FROM reports WHERE id<>$1)", report)
}

const presenterEmail = "presenter.demo@ku.th"

func TestSeedPresenter(t *testing.T) {
	f := newFixture(t)
	opts := Options{PresenterEmail: presenterEmail}
	if err := f.run(opts); err == nil || !strings.Contains(err.Error(), "presenter must log in") {
		t.Fatalf("missing presenter: %v", err)
	}
	f.check("(SELECT count(*)=0 FROM users) AND (SELECT count(*)=0 FROM reports) AND (SELECT count(*)=0 FROM tickets) AND (SELECT count(*)=0 FROM record_sequences)")
	owner := f.user("presenter")
	f.must(f.run(opts))
	f.check(`count(*)=3 AND count(*) FILTER(WHERE r.status='DRAFT')=1 AND count(*) FILTER(WHERE t.status='WAITING_INFORMATION')=1
 AND count(*) FILTER(WHERE t.status='RESOLVED' AND NOT EXISTS(SELECT FROM feedback_submissions WHERE ticket_id=t.id))=1
 FROM reports r LEFT JOIN tickets t ON t.id=r.ticket_id WHERE r.reporter_id=$1`, owner)
	f.check("count(*)=27 FROM reports WHERE reporter_id::text LIKE $1", prefix+"%")
	f.check(`count(*)=1 FROM thread_messages m JOIN thread_message_images i ON m.id=i.thread_message_id JOIN tickets t ON t.id=m.ticket_id
 WHERE t.status='WAITING_INFORMATION' AND m.author_id=$1 AND i.uploaded_by=$1`, owner)
	f.check("count(*)=0 FROM reports r LEFT JOIN tickets t ON r.ticket_id=t.id WHERE reviewed_by=reporter_id OR confirmed_by=$1", owner)
	other := f.user("second")
	for _, email := range []string{"", "second.demo@ku.th"} {
		if err := f.run(Options{PresenterEmail: email}); err == nil || !strings.Contains(err.Error(), "presenter changed") {
			t.Fatalf("changed presenter: %v", err)
		}
	}
	f.must(f.run(Options{Reset: true, PresenterEmail: "second.demo@ku.th"}))
	f.check("count(*)=3 AND bool_and(reporter_id=$1) FROM reports WHERE reporter_id IN ($1,$2)", other, owner)
}

func TestSeedAI(t *testing.T) {
	var reports, tickets atomic.Int64
	const vector = `{"model":"mock","dimensions":2,"text_version":"v1","values":[0.6,0.8]}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		var body string
		switch r.URL.Path {
		case "/healthz":
			body = `{"status":"ok"}`
		case "/v1/triage/analyze":
			reports.Add(1)
			var req ai.AnalyzeRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Item.Location == nil || req.Item.Location.Name == "" || req.Item.Location.Latitude == nil || req.Item.Location.Longitude == nil {
				t.Errorf("missing location: %v", err)
			}
			if len(req.Tasks) != 1 || req.Tasks[0] != "embed" {
				t.Errorf("unexpected tasks %v", req.Tasks)
			}
			body = `{"keywords":[],"embedding":` + vector + "}"
		case "/v1/triage/embed-ticket":
			tickets.Add(1)
			var req ai.EmbedTicketRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.LocationName == nil || *req.LocationName == "" || req.CategoryName == nil || *req.CategoryName == "" {
				t.Errorf("missing ticket context: %v", err)
			}
			meta := req.ReportEmbeddingMeta
			if meta == nil || meta.Model != "mock" || meta.TextVersion != "v1" || meta.Dimensions != 2 || len(req.ReportEmbeddings) == 0 || req.SummaryWeight != 0.6 || req.ReportsWeight != 0.4 {
				t.Errorf("invalid blend for %s", req.Title)
			}
			body = `{"blended_embedding":` + vector + "}"
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		if _, err := w.Write([]byte(body)); err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	for _, name := range []string{"fresh", "existing"} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			f.client = ai.NewClient(server.URL, "")
			if name == "existing" {
				f.must(f.run(Options{}))
			}
			reports.Store(0)
			tickets.Store(0)
			checkCalls := func(a, b int64) {
				t.Helper()
				if reports.Load() != a || tickets.Load() != b {
					t.Fatalf("calls analyze=%d ticket=%d, want %d and %d", reports.Load(), tickets.Load(), a, b)
				}
			}
			f.must(f.run(Options{WithAI: true}))
			checkCalls(27, 12)
			f.must(f.run(Options{WithAI: true}))
			checkCalls(27, 12)
			f.exec("DELETE FROM ticket_embeddings WHERE ticket_id=(SELECT ticket_id FROM ticket_embeddings LIMIT 1)")
			f.must(f.run(Options{WithAI: true}))
			checkCalls(27, 13)
			f.check(`count(*)>0 AND bool_and(embedding_model IS NOT DISTINCT FROM 'mock' AND embedding_dimensions IS NOT DISTINCT FROM 2
 AND embedding_text_version IS NOT DISTINCT FROM 'v1' AND embedding_values IS NOT DISTINCT FROM ARRAY[0.6,0.8]::float8[])
 FROM ai_analysis_runs WHERE status='COMPLETED' AND NOT is_outdated`)
			f.check(`count(*)=12 AND bool_and(status<>'RESOLVED' AND cardinality(keywords)>=1
 AND embedding_values=ARRAY[0.6,0.8]::float8[]) FROM ticket_embeddings JOIN tickets ON tickets.id=ticket_id`)
		})
	}
}

func TestSeedRehearsal(t *testing.T) {
	f := newFixture(t)
	presenter, other := f.user("presenter"), f.user("independent")
	master := f.value("SELECT md5(string_agg(c::text,',' ORDER BY id)) FROM categories c")
	f.must(f.run(Options{PresenterEmail: presenterEmail}))
	reviewer := f.user("reviewer")
	f.exec(`WITH scoped AS (UPDATE users SET reviewer_campus_id=campus_id WHERE id=$1 RETURNING id)
 INSERT INTO user_roles(user_id,role) SELECT id,'REVIEWER' FROM scoped`, reviewer)
	independent := f.ticket()
	f.exec("UPDATE tickets SET confirmed_by=$1 WHERE id=$2", reviewer, independent)
	report := f.report(other, independent)
	f.exec(`UPDATE reports SET requested_target_ticket_id=(SELECT id FROM tickets WHERE status='CONFIRMED' AND id<>$2 LIMIT 1) WHERE id=$1`, report, independent)
	f.exec(`INSERT INTO report_images(report_id,uploaded_by,storage_key,file_name,mime_type,size_bytes) VALUES($1,$2,'real/photo.jpg','photo.jpg','image/jpeg',4)`, report, other)
	f.must(f.store.Put(t.Context(), "real/photo.jpg", "image/jpeg", []byte("real")))

	live := f.ticket()
	f.exec("UPDATE tickets SET confirmed_by=$1 WHERE id=$2", reviewer, live)
	f.exec(`UPDATE reports SET status='CONFIRMED',ticket_id=$1,reviewed_at=now(),reviewed_by=(SELECT confirmed_by FROM tickets WHERE id=$1)
 WHERE id=(SELECT id FROM reports WHERE status='PENDING_REVIEW' LIMIT 1)`, live)
	f.exec(`INSERT INTO ticket_department_assignments(ticket_id,department_id,assigned_by,assigned_at)
 SELECT $1,department_id,$2,now() FROM ticket_department_assignments LIMIT 1`, live, reviewer)
	f.exec(`INSERT INTO public_activity_events(id,ticket_id,type,actor_id,actor_role,new_status,summary,evidence_images,created_at)
 SELECT gen_random_uuid(),id,'TICKET_CONFIRMED',confirmed_by,'REVIEWER','CONFIRMED',title,'[]',now() FROM tickets WHERE id=$1`, live)
	f.exec(`INSERT INTO audit_logs(id,entity_type,entity_id,action,actor_type,actor_user_id,actor_roles,campus_id)
 SELECT gen_random_uuid(),'TICKET',id,'TICKET_CONFIRMED','USER',confirmed_by,'["REVIEWER"]',campus_id FROM tickets WHERE id=$1`, live)
	f.exec(`WITH message AS (INSERT INTO thread_messages(ticket_id,author_id,author_role,body)
 SELECT ticket_id,$1,'REPORTER','live reply' FROM reports JOIN tickets ON tickets.id=ticket_id WHERE reporter_id=$1 AND tickets.status='WAITING_INFORMATION' RETURNING id,ticket_id)
 INSERT INTO thread_message_images(thread_message_id,ticket_id,uploaded_by,storage_key,file_name,mime_type,size_bytes)
 SELECT id,ticket_id,$1,'live/photo.jpg','photo.jpg','image/jpeg',4 FROM message`, presenter)
	f.must(f.store.Put(t.Context(), "live/photo.jpg", "image/jpeg", []byte("live")))
	f.exec(`INSERT INTO feedback_submissions(ticket_id,reporter_id,speed_satisfied,quality_satisfied,communication_satisfied,overall_satisfied)
 SELECT ticket_id,$1,true,true,true,true FROM reports JOIN tickets ON tickets.id=ticket_id WHERE reporter_id=$1 AND tickets.status='RESOLVED'`, presenter)
	f.exec("INSERT INTO ticket_affected_users(ticket_id,user_id) VALUES($1,$2)", live, other)
	f.check("count(*)=1 FROM thread_message_images WHERE storage_key='live/photo.jpg' AND uploaded_by=$1", presenter)
	f.check("count(*)=1 FROM feedback_submissions WHERE reporter_id=$1", presenter)
	f.check("count(*)=1 FROM reports WHERE id=$1 AND requested_target_ticket_id IS NOT NULL AND requested_target_ticket_id<>ticket_id", report)
	keys := strings.Split(f.value(`SELECT string_agg(storage_key,',') FROM (
 SELECT storage_key FROM report_images WHERE storage_key<>'real/photo.jpg' UNION ALL SELECT storage_key FROM activity_evidence_images UNION ALL SELECT storage_key FROM thread_message_images) k`), ",")
	for _, key := range keys {
		_, err := f.store.Get(t.Context(), key)
		f.must(err)
	}
	f.must(f.run(Options{CleanOnly: true}))
	f.check("count(*)=1 AND bool_and(id=$1) FROM tickets", independent)
	f.check("count(*)=1 AND bool_and(id=$1 AND requested_target_ticket_id IS NULL AND ticket_id=$2 AND reporter_id=$3) FROM reports", report, independent, other)
	f.check("count(*)=3 AND bool_and(id IN ($1,$2,$3)) FROM users", presenter, other, reviewer)
	f.check("count(*)=3 FROM sessions WHERE user_id IN ($1,$2,$3)", presenter, other, reviewer)
	f.check("count(*)=1 FROM report_images WHERE report_id=$1 AND storage_key='real/photo.jpg'", report)
	f.check("md5(string_agg(c::text,',' ORDER BY id))=$1 FROM categories c", master)
	for _, table := range []string{"ticket_affected_users", "audit_logs", "ticket_department_assignments", "thread_messages", "thread_message_images", "feedback_submissions", "public_activity_events", "activity_evidence_images"} {
		f.check("count(*)=0 FROM " + table)
	}
	for _, key := range keys {
		if _, err := f.store.Get(t.Context(), key); !errors.Is(err, storage.ErrObjectNotFound) {
			t.Errorf("%s: %v", key, err)
		}
	}
	data, err := f.store.Get(t.Context(), "real/photo.jpg")
	f.must(err)
	if string(data) != "real" {
		t.Fatal("independent object changed")
	}
	f.must(f.run(Options{Reset: true, PresenterEmail: presenterEmail}))
	for table, want := range map[string]int{"users": 12, "reports": 30, "tickets": 18} {
		f.check("count(*)=$1 FROM "+table+" WHERE id::text LIKE $2", want, prefix+"%")
	}
}

func TestSeedTextOnlyThreadReply(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	d, err := Load(datasetPath, imagesPath)
	if err != nil {
		t.Fatal(err)
	}
	var target Ticket
	for i, ticket := range d.Tickets {
		if ticket.Status == "WAITING_INFORMATION" && ticket.Reply != "" && ticket.Image != "" {
			target = ticket
			d.Tickets[i].Image = ""
			break
		}
	}
	if target.ID == "" {
		t.Fatal("missing waiting ticket with an illustrated reply")
	}
	data, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "dataset.json")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := Run(ctx, f.db, f.store, nil, Options{Dataset: path, ImagesDir: imagesPath}); err != nil {
		t.Fatal(err)
	}

	var messagesOK bool
	var images int
	err = f.db.QueryRowContext(ctx, `SELECT
		array_agg(message_type::text ORDER BY created_at) = ARRAY['SESSION_OPENED','USER_MESSAGE','USER_MESSAGE']
		AND array_agg(author_role::text ORDER BY created_at) = ARRAY['DEPARTMENT_STAFF','DEPARTMENT_STAFF','REPORTER']
		AND array_agg(body::text ORDER BY created_at) = ARRAY['',$2::text,$3::text],
		(SELECT count(*) FROM thread_message_images WHERE ticket_id = $1)
		FROM thread_messages WHERE ticket_id = $1`, target.ID, target.Question, target.Reply).Scan(&messagesOK, &images)
	if err != nil {
		t.Fatal(err)
	}
	if !messagesOK || images != 0 {
		t.Fatalf("ticket %s: expected messages match=%t, images=%d", target.ID, messagesOK, images)
	}
}
