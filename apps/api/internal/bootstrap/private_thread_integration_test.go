package bootstrap

import (
	"context"
	"errors"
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

func TestPrivateThreadConstraintsPostgres(t *testing.T) {
	db, _ := testDatabaseWithURL(t)
	ctx := t.Context()
	for name, query := range map[string]string{
		"thread_messages_author_role_check": `INSERT INTO thread_messages(ticket_id,author_id,author_role,body) VALUES (gen_random_uuid(),gen_random_uuid(),'REVIEWER','Constraint probe')`,
		"thread_message_images_check":       `INSERT INTO thread_message_images(ticket_id,uploaded_by,storage_key,file_name,mime_type,size_bytes) VALUES(gen_random_uuid(),gen_random_uuid(),'probe','probe.png','image/png',1)`,
	} {
		var check *pgconn.PgError
		if err := db.DB(ctx).Exec(query).Error; !errors.As(err, &check) || check.Code != "23514" || check.ConstraintName != name {
			t.Fatalf("want %s, got %v", name, err)
		}
	}
}
