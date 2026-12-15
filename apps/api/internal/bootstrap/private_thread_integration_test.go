package bootstrap

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/storage"
	mediaDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/adapters/outbound/postgres"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	threadsDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/adapters/outbound/postgres"
	threads "github.com/thg1rb/ku-spot/apps/api/internal/modules/threads/application"
	ticketDB "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/adapters/outbound/postgres"
	"github.com/thg1rb/ku-spot/apps/api/internal/platform/database"
)

func testThreadPurger(t *testing.T, db *database.Connection, objects media.ObjectStore, audit threads.Audit) *threads.Purger {
	t.Helper()
	images := media.NewThreadImages(mediaDB.ThreadRepository{Connection: db}, objects, nil, time.Now)
	purge := threads.NewPurger(threadsDB.Repository{Repository: ticketDB.New(db), Connection: db}, images, audit)
	purge.SetBaseContext(t.Context())
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := purge.Wait(ctx); err != nil {
			t.Error(err)
		}
	})
	return purge
}

func seedThreadRetention(t *testing.T, db *database.Connection, objects media.ObjectStore, ticketID, reporterID string) []string {
	t.Helper()
	ctx := t.Context()
	statement := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	marker, message := uuid.NewString(), uuid.NewString()
	statement(`
 INSERT INTO thread_messages (id,ticket_id,author_id,author_role,body,message_type)
 VALUES (?,?,?,'REPORTER','','SESSION_OPENED'), (?,?,?,'REPORTER','Private message','USER_MESSAGE')
 `, marker, ticketID, reporterID, message, ticketID, reporterID)
	keys := []string{"threads/test/" + uuid.NewString() + ".png", "threads/test/" + uuid.NewString() + ".png"}
	for _, key := range keys {
		if err := objects.Put(ctx, key, "image/png", []byte("test object")); err != nil {
			t.Fatal(err)
		}
	}
	statement(`
 INSERT INTO thread_message_images (ticket_id,thread_message_id,uploaded_by,storage_key,file_name,mime_type,size_bytes,expires_at)
 VALUES (?,?,?,?,'test.png','image/png',11,NULL),(?,NULL,?,?,'staged.png','image/png',11,now()+interval '1 hour')
 `, ticketID, message, reporterID, keys[0], ticketID, reporterID, keys[1])
	return keys
}

func assertThreadRetention(t *testing.T, db *database.Connection, purger *threads.Purger, objects media.ObjectStore, ticketID string, keys []string, resolved bool) {
	t.Helper()
	ctx := t.Context()
	if err := purger.Wait(ctx); err != nil {
		t.Fatal(err)
	}
	for _, key := range keys {
		if _, err := objects.Get(ctx, key); !errors.Is(err, storage.ErrObjectNotFound) {
			t.Fatalf("private object should be gone: %v", err)
		}
	}
	for _, table := range []string{"thread_messages", "thread_message_images"} {
		var count int64
		if err := db.DB(ctx).Table(table).Where("ticket_id=?", ticketID).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("%s retained %d private rows: %v", table, count, err)
		}
	}
	if resolved {
		var count int64
		err := db.DB(ctx).Table("audit_logs").Where(`
  entity_id=? AND entity_type='TICKET' AND action='PURGE_RESOLVED_THREAD' AND actor_type='SYSTEM'
  AND details = jsonb_build_object('imagesDeleted', ?::integer, 'messagesDeleted', 2)`, ticketID, len(keys)).Count(&count).Error
		if err != nil || count != 1 {
			t.Fatalf("expected one private purge audit, got %d: %v", count, err)
		}
	}
}

func TestPrivateThreadMigrationPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx := t.Context()
	migrate := func(args ...string) {
		t.Helper()
		cmd := exec.CommandContext(ctx, "go", append([]string{"run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations"}, args...)...)
		cmd.Dir = "../.."
		cmd.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("goose %v: %v (%s)", args, err, strings.ReplaceAll(string(out), dsn, "[database URL]"))
		}
	}
	execute := func(sql string, args ...any) {
		t.Helper()
		if err := db.DB(ctx).Exec(sql, args...).Error; err != nil {
			t.Fatal(err)
		}
	}
	migrate("down-to", "20261202063146")
	user, ticket := uuid.NewString(), uuid.NewString()
	if err := db.WithTx(ctx, func(tx context.Context) error {
		if err := db.DB(tx).Exec(`
  INSERT INTO users (id,auth_provider,provider_subject_id,username,real_name,email)
  VALUES (?,'GOOGLE','legacy-thread','legacy_thread','Legacy','legacy-thread@ku.th')`, user).Error; err != nil {
			return err
		}
		return db.DB(tx).Exec("INSERT INTO user_roles (user_id,role) VALUES (?,'REVIEWER')", user).Error
	}); err != nil {
		t.Fatal(err)
	}
	execute(`
 INSERT INTO tickets (id,ticket_number,title,summary,status,severity,category_id,location_name,lat,lng,confirmed_by)
 VALUES (?,'TKT-2026-99998','Legacy','Legacy','WAITING_INFORMATION','LOW',(SELECT id FROM categories LIMIT 1),'Gate',13.85,100.56,?)`, ticket, user)
	execute("INSERT INTO thread_messages (ticket_id,author_id,author_role,body) VALUES (?,?,'REVIEWER','keep text')", ticket, user)
	execute(`
 INSERT INTO email_notification_logs(event_type,ticket_id,recipient_user_id,recipient_email,subject,body_preview,payload)
 VALUES ('WAITING_INFORMATION',?,?,'legacy-thread@ku.th','Thread','https://ku.example/tickets/TKT-2026-99998',
 '{"excerpt":"old private text","role":"REVIEWER"}')`, ticket, user)

	migrate("up-to", "20261205084759")
	var legacy struct{ Body, MessageType string }
	if err := db.DB(ctx).Table("thread_messages").Where("ticket_id=?", ticket).Take(&legacy).Error; err != nil || legacy.Body != "keep text" || legacy.MessageType != "USER_MESSAGE" {
		t.Fatalf("legacy message changed: %+v, %v", legacy, err)
	}
	var payload string
	if err := db.DB(ctx).Raw("SELECT payload::text FROM email_notification_logs WHERE ticket_id=?", ticket).Scan(&payload).Error; err != nil || strings.Contains(payload, "excerpt") || !strings.Contains(payload, "REVIEWER") {
		t.Fatalf("unexpected legacy snapshot after scrub: %s (%v)", payload, err)
	}
	execute(`INSERT INTO thread_messages (ticket_id,author_id,author_role,body,message_type)
 VALUES (?,?,'REVIEWER','','SESSION_OPENED'), (?,?,'REVIEWER','','USER_MESSAGE')`, ticket, user, ticket, user)
	migrate("down-to", "20261202063146")
	var messages []string
	if err := db.DB(ctx).Table("thread_messages").Where("ticket_id=?", ticket).Pluck("body", &messages).Error; err != nil || len(messages) != 1 || messages[0] != "keep text" || db.DB(ctx).Migrator().HasTable("thread_message_images") {
		t.Fatalf("unexpected rollback messages: %v (%v)", messages, err)
	}
	// Seed the legacy schema before verifying the author-role migration.
	migrate("up-to", "20261213095000")
	reviewerMessage, reporterMessage, staffMessage := uuid.NewString(), uuid.NewString(), uuid.NewString()
	for _, message := range []struct{ id, role string }{
		{reviewerMessage, "REVIEWER"}, {reporterMessage, "REPORTER"}, {staffMessage, "DEPARTMENT_STAFF"},
	} {
		execute(`INSERT INTO thread_messages(id,ticket_id,author_id,author_role,author_department_id,body)
      VALUES (?,?,?,?,CASE WHEN ? = 'DEPARTMENT_STAFF' THEN (SELECT id FROM departments ORDER BY id LIMIT 1) END,'A private message')`,
			message.id, ticket, user, message.role, message.role)
		execute(`INSERT INTO thread_message_images(ticket_id,thread_message_id,uploaded_by,storage_key,file_name,mime_type,size_bytes,created_at)
     VALUES (?,?,?,?,'proof.png','image/png',5,now()-interval '1 day')`, ticket, message.id, user, message.id)
	}
	execute(`INSERT INTO audit_logs(entity_type,entity_id,action,actor_type,actor_user_id,actor_roles)
    VALUES ('TICKET',?,'REQUEST_INFO','USER',?,'["REVIEWER"]')`, ticket, user)
	execute(`INSERT INTO public_activity_events(ticket_id,type,actor_id,actor_role,summary)
    VALUES (?,'STATUS_CHANGED',?,'REVIEWER','Requested information')`, ticket, user)
	snapshot := func() string {
		t.Helper()
		var history string
		if err := db.DB(ctx).Raw(`SELECT jsonb_build_array(
     (SELECT to_jsonb(a) FROM audit_logs a WHERE entity_id=?),
     (SELECT to_jsonb(p) FROM public_activity_events p WHERE ticket_id=?),
     (SELECT to_jsonb(e) FROM email_notification_logs e WHERE ticket_id=?))::text`, ticket, ticket, ticket).Scan(&history).Error; err != nil {
			t.Fatal(err)
		}
		return history
	}
	history := snapshot()
	requireCount := func(want int, query string, args ...any) {
		t.Helper()
		var got int
		if err := db.DB(ctx).Raw(query, args...).Scan(&got).Error; err != nil || got != want {
			t.Fatalf("want %d, got %d (%v): %s", want, got, err, query)
		}
	}
	const insertReviewer = `INSERT INTO thread_messages(ticket_id,author_id,author_role,body) VALUES (?,?,'REVIEWER','Constraint probe')`
	migrate("up-to", "20261214103529")
	requireCount(0, "SELECT count(*) FROM thread_messages WHERE ticket_id=? AND author_role='REVIEWER'", ticket)
	requireCount(1, `SELECT count(*) FROM thread_message_images WHERE storage_key=? AND thread_message_id IS NULL
    AND expires_at BETWEEN now()-interval '1 minute' AND now()`, reviewerMessage)
	requireCount(2, `SELECT count(*) FROM thread_message_images i JOIN thread_messages m ON m.id=i.thread_message_id
    WHERE m.id IN (?,?) AND i.expires_at IS NULL`, reporterMessage, staffMessage)
	if snapshot() != history {
		t.Fatal("migration modified historical records")
	}
	var check *pgconn.PgError
	if err := db.DB(ctx).Exec(insertReviewer, ticket, user).Error; !errors.As(err, &check) ||
		check.Code != "23514" || check.ConstraintName != "thread_messages_author_role_check" {
		t.Fatalf("want author role CHECK violation, got %v", err)
	}
	migrate("down")
	requireCount(0, "SELECT count(*) FROM thread_messages WHERE id=?", reviewerMessage)
	execute(insertReviewer, ticket, user)
	requireCount(1, "SELECT count(*) FROM thread_messages WHERE ticket_id=? AND author_role='REVIEWER'", ticket)
	migrate("up-to", "20261214103529")
	requireCount(0, "SELECT count(*) FROM thread_messages WHERE ticket_id=? AND author_role='REVIEWER'", ticket)
	objects := storage.NewMemory()
	if err := objects.Put(ctx, reviewerMessage, "image/png", []byte("proof")); err != nil {
		t.Fatal(err)
	}
	images := media.NewThreadImages(mediaDB.ThreadRepository{Connection: db}, objects, nil, time.Now)
	if count, err := images.PurgeExpiredThreadImages(ctx); count != 1 || err != nil {
		t.Fatalf("want one expired attachment purged, got %d (%v)", count, err)
	}
	if _, err := objects.Get(ctx, reviewerMessage); !errors.Is(err, storage.ErrObjectNotFound) {
		t.Fatalf("legacy object was not purged: %v", err)
	}
}
