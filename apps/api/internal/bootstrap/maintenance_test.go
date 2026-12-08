package bootstrap

import (
	"context"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

func TestMaintenanceTickPurgesExpiredSessionPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	app, err := New(ctx, config.Config{
		DatabaseURL: dsn,
		Storage:     config.Storage{CleanupInterval: 10 * time.Millisecond},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := app.Database.Close(); err != nil {
			t.Error(err)
		}
	}()
	if err := db.DB(ctx).Exec(`
		INSERT INTO users (id, auth_provider, provider_subject_id, username, real_name, email)
		VALUES ('91ab37ad-6fb5-40cd-ae54-f5f9b05a925a', 'GOOGLE', 'maintenance', 'maintenance', 'Maintenance', 'maintenance@ku.th');
		INSERT INTO user_roles (user_id, role) VALUES ('91ab37ad-6fb5-40cd-ae54-f5f9b05a925a', 'REPORTER');
		INSERT INTO sessions (token_hash, user_id, expires_at)
		VALUES ('maintenance-expired', '91ab37ad-6fb5-40cd-ae54-f5f9b05a925a', now() - interval '1 hour');
	`).Error; err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		app.RunMaintenance(ctx)
	}()
	defer func() {
		cancel()
		<-done
	}()
	poll := time.NewTicker(10 * time.Millisecond)
	defer poll.Stop()
	for {
		var count int64
		if err := db.DB(ctx).Table("sessions").Where("token_hash = ?", "maintenance-expired").Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count == 0 {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatal("maintenance did not purge the expired session")
		case <-poll.C:
		}
	}
}
