package database

import (
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestOpenFailsFastOnMigrationVersionError(t *testing.T) {
	t.Parallel()

	loadErr := errors.New("invalid migration filename")
	conn, err := open("invalid DSN", func() ([]int64, error) {
		return nil, loadErr
	})
	if conn != nil {
		t.Fatal("expected no database connection after migration version load failure")
	}
	if !errors.Is(err, loadErr) || !strings.Contains(err.Error(), "load embedded migration versions") {
		t.Fatalf("expected a wrapped migration version load error, got %v", err)
	}
}

func TestCheckMigrationReadiness(t *testing.T) {
	for _, tt := range []struct {
		name    string
		history map[int64]bool
		readErr error
		want    string
	}{
		{"all applied with newer version", map[int64]bool{1: true, 2: true, 3: true}, nil, ""},
		{"gap", map[int64]bool{2: true}, nil, "pending schema migrations [1]: run make migrate"},
		{"rolled back", map[int64]bool{1: true, 2: false}, nil, "pending schema migrations [2]: run make migrate"},
		{"missing table", nil, &pgconn.PgError{Code: "42P01"}, "pending schema migrations [1 2]: run make migrate"},
		{"query failed", nil, errors.New("connection reset"), "read Goose migration history: connection reset"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			err := checkMigrationReadiness(t.Context(), []int64{1, 2}, tt.history, tt.readErr)
			if tt.want == "" && err != nil || tt.want != "" && (err == nil || !strings.Contains(err.Error(), tt.want)) {
				t.Fatalf("got %v, want %q", err, tt.want)
			}
		})
	}
}
