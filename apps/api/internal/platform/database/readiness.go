package database

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/thg1rb/ku-spot/apps/api/migrations"
)

var expectedVersions, migrationFilesErr = migrations.Versions()

func (c *Connection) Check(ctx context.Context) error {
	if _, err := c.pool.ExecContext(ctx, "SELECT 1"); err != nil {
		return fmt.Errorf("check database connectivity: %w", err)
	}
	if migrationFilesErr != nil {
		return migrationFilesErr
	}
	applied, err := c.appliedMigrationVersions(ctx)
	return checkMigrationReadiness(ctx, expectedVersions, applied, err)
}

func (c *Connection) appliedMigrationVersions(ctx context.Context) (map[int64]bool, error) {
	rows, err := c.pool.QueryContext(ctx, `
		SELECT DISTINCT ON (version_id) version_id, is_applied
		FROM goose_db_version
		WHERE version_id > 0
		ORDER BY version_id, id DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	applied := make(map[int64]bool)
	for rows.Next() {
		var version int64
		var isApplied bool
		if err := rows.Scan(&version, &isApplied); err != nil {
			return nil, err
		}
		applied[version] = isApplied
	}
	return applied, rows.Err()
}

func checkMigrationReadiness(ctx context.Context, expected []int64, applied map[int64]bool, err error) error {
	var pgErr *pgconn.PgError
	tableMissing := errors.As(err, &pgErr) && pgErr.Code == "42P01"
	if err != nil && !tableMissing {
		return fmt.Errorf("read Goose migration history: %w", err)
	}

	var pending []int64
	for _, version := range expected {
		if tableMissing || !applied[version] {
			pending = append(pending, version)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	slog.WarnContext(ctx, "database schema migrations are pending",
		"pending_versions", pending, "migration_table_missing", tableMissing, "operator_action", "make migrate")
	return fmt.Errorf("pending schema migrations %v: run make migrate", pending)
}
