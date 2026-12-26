package seeddemo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	"log"
	"strings"
	"time"
)

type Options struct {
	Dataset, ImagesDir, PresenterEmail string
	Reset, CleanOnly, WithAI           bool
}
type ObjectStore interface {
	EnsureBucket(context.Context) error
	Get(context.Context, string) ([]byte, error)
	Put(context.Context, string, string, []byte) error
	Delete(context.Context, string) error
}
type seed struct {
	ctx   context.Context
	tx    *sql.Tx
	store ObjectStore
	Dataset
	now                             time.Time
	users, staff, owners, locations map[string]string
	reviewer, presenter             string
	year                            int
	keys                            map[string]bool
	backups                         map[string][]byte
	uploads, embeddings             int
	err                             error
}

func child(parent, kind string, index int) string {
	sum := uuid.NewSHA1(uuid.NameSpaceURL, []byte(fmt.Sprintf("%s/%s/%d", parent, kind, index)))
	return prefix + sum.String()[24:]
}
func nullable(v string) any {
	if v == "" {
		return nil
	}
	return v
}
func (s *seed) at(h int) time.Time { return s.now.Add(time.Duration(h) * time.Hour) }
func (s *seed) exec(q string, args ...any) {
	if s.err != nil {
		return
	}
	_, err := s.tx.ExecContext(s.ctx, q, args...)
	if err != nil {
		s.err = fmt.Errorf("%.65s: %w", q, err)
	}
}
func (s *seed) insert(table, cols string, args ...any) {
	if s.err != nil {
		return
	}
	params := make([]string, len(args))
	for i := range args {
		params[i] = fmt.Sprintf("$%d", i+1)
	}
	s.exec("INSERT INTO "+table+" ("+cols+") VALUES ("+strings.Join(params, ",")+")", args...)
}
func Run(ctx context.Context, db *sql.DB, store ObjectStore, client *ai.Client, o Options) error {
	s := &seed{ctx: ctx, store: store, backups: map[string][]byte{}, keys: map[string]bool{}, users: map[string]string{}, staff: map[string]string{}, owners: map[string]string{}, locations: map[string]string{}}
	if !o.CleanOnly {
		d, err := Load(o.Dataset, o.ImagesDir)
		if err != nil {
			return err
		}
		s.Dataset = d
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err := tx.Rollback(); err == nil {
			s.restore(ctx)
		}
	}()
	s.tx = tx
	s.exec("SELECT pg_advisory_xact_lock(381726401)")
	if s.err != nil {
		return s.err
	}
	if err := tx.QueryRowContext(ctx, "SELECT now(),extract(year from now() at time zone 'Asia/Bangkok')::int").Scan(&s.now, &s.year); err != nil {
		return err
	}
	if err := s.apply(o, client); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		s.restore(ctx)
		return err
	}
	var failures []error
	for key := range s.keys {
		if err := store.Delete(ctx, key); err != nil {
			failures = append(failures, fmt.Errorf("delete %s: %w", key, err))
		}
	}
	log.Printf("demo users=%d tickets=%d reports=%d uploads=%d embeddings=%d presenter=%t", len(s.Users), len(s.Tickets), len(s.Reports), s.uploads, s.embeddings, s.presenter != "")
	return errors.Join(failures...)
}

func (s *seed) populate() {
	for _, u := range s.Users {
		s.users[u.Username] = u.ID
		var review any
		if u.Role == "REVIEWER" {
			review = campus
			s.reviewer = u.ID
		}
		if u.DepartmentID != "" {
			s.staff[u.DepartmentID] = u.ID
		}
		s.insert("users", "id,auth_provider,provider_subject_id,username,real_name,email,email_verified,hosted_domain,department_id,campus_id,reviewer_campus_id", u.ID, "GOOGLE", "demo-"+u.Username, u.Username, u.Username, "demo-"+u.Username+"@ku.th", true, "ku.th", nullable(u.DepartmentID), campus, review)
		s.insert("user_roles", "user_id,role", u.ID, u.Role)
	}
	for _, r := range s.Reports {
		if r.TicketID != "" {
			s.owners[r.TicketID] = s.owner(r)
		}
	}
	for _, t := range s.Tickets {
		s.ticket(t)
	}
	for _, r := range s.Reports {
		s.report(r)
	}
	for _, t := range s.Tickets {
		if t.ReevaluationFactors != (Factors{}) {
			s.reevaluate(t)
		}
	}
	for _, a := range s.AffectedUsers {
		s.insert("ticket_affected_users", "ticket_id,user_id,created_at", a.TicketID, s.users[a.Username], s.at(-24))
	}
}
func (s *seed) owner(r Report) string {
	if r.AssignToPresenter && s.presenter != "" {
		return s.presenter
	}
	return s.users[r.Reporter]
}
func (s *seed) number(kind string) string {
	if s.err != nil {
		return ""
	}
	col := "ticket_number FROM tickets"
	if kind == "RPT" {
		col = "report_number FROM reports"
	}
	var n int
	s.err = s.tx.QueryRowContext(s.ctx, `INSERT INTO record_sequences(kind,year,last_value)
 SELECT $1::text,$2::int,coalesce(max(right(num,5)::integer),0)+1 FROM (SELECT `+col+` AS x) AS records(num)
 WHERE num LIKE $1||'-'||$2::int::text||'-%'
 ON CONFLICT(kind,year) DO UPDATE SET last_value=greatest(record_sequences.last_value+1,excluded.last_value) RETURNING last_value`, kind, s.year).Scan(&n)
	return fmt.Sprintf("%s-%04d-%05d", kind, s.year, n)
}
func (s *seed) location(id string) string {
	if s.err != nil {
		return ""
	}
	if s.locations[id] == "" {
		var name string
		s.err = s.tx.QueryRowContext(s.ctx, "SELECT name FROM campus_locations WHERE id=$1 AND campus_id=$2", id, campus).Scan(&name)
		s.locations[id] = name
	}
	return s.locations[id]
}

func (s *seed) ensureSeed() error {
	tx, ctx, store := s.tx, s.ctx, s.store
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE id::text LIKE 'd3a00000-0000-4000-8000-%'`).Scan(&n); err != nil {
		return err
	}
	if n != 0 {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM reports WHERE id::text LIKE 'd3a00000-0000-4000-8000-%'`).Scan(&count); err != nil {
			return err
		}
		if n != 12 || count != 30 {
			return errors.New("partial demo: run seed-demo-reset")
		}
		return s.verifyPresenter()

	}
	if err := store.EnsureBucket(ctx); err != nil {
		return err
	}
	s.populate()
	if s.err != nil {
		return s.err
	}
	return nil
}
func (s *seed) verifyPresenter() error {
	tx, ctx := s.tx, s.ctx
	for _, r := range s.Reports {
		if r.AssignToPresenter {
			var owner string
			if err := tx.QueryRowContext(ctx, "SELECT reporter_id FROM reports WHERE id=$1", r.ID).Scan(&owner); err != nil {
				return err
			}
			if (s.presenter != "" && owner != s.presenter) || (s.presenter == "" && !strings.HasPrefix(owner, prefix)) {
				return errors.New("presenter changed: use seed-demo-reset")
			}
		}
	}
	log.Print("demo already present")
	return nil
}
func (s *seed) apply(o Options, client *ai.Client) error {
	ctx, tx := s.ctx, s.tx
	if o.PresenterEmail != "" {
		err := tx.QueryRowContext(ctx, `SELECT id FROM users WHERE lower(email)=lower($1) AND is_active AND id::text NOT LIKE 'd3a00000-0000-4000-8000-%' AND EXISTS (SELECT 1 FROM user_roles WHERE user_id=users.id AND role='REPORTER') FOR UPDATE`, o.PresenterEmail).Scan(&s.presenter)
		if err != nil {
			return fmt.Errorf("presenter must log in via Google first with an active reporter account: %w", err)
		}
	}
	if o.Reset || o.CleanOnly {
		if err := s.clean(); err != nil {
			return err
		}
	}
	if !o.CleanOnly {
		if err := s.ensureSeed(); err != nil {
			return err
		}
		if o.WithAI && client != nil {
			s.enrich(client)
		}
	}
	if s.err != nil {
		return s.err
	}
	return nil
}
