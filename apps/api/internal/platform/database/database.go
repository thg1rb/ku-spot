package database

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/migrations"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type Connection struct {
	db               *gorm.DB
	pool             *sql.DB
	expectedVersions []int64
}

func Open(dsn string) (*Connection, error) {
	return open(dsn, migrations.Versions)
}

func open(dsn string, loadVersions func() ([]int64, error)) (*Connection, error) {
	expectedVersions, err := loadVersions()
	if err != nil {
		return nil, fmt.Errorf("load embedded migration versions: %w", err)
	}

	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{
		DisableAutomaticPing: true,
		Logger:               logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, errors.New("initialize PostgreSQL connection")
	}
	pool, err := db.DB()
	if err != nil {
		return nil, errors.New("initialize PostgreSQL connection pool")
	}
	pool.SetMaxOpenConns(10)
	pool.SetMaxIdleConns(5)
	pool.SetConnMaxIdleTime(5 * time.Minute)
	pool.SetConnMaxLifetime(30 * time.Minute)
	return &Connection{db: db, pool: pool, expectedVersions: expectedVersions}, nil
}

func (c *Connection) Close() error {
	return c.pool.Close()
}

// FormatFloat64Array formats a float64 slice into PostgreSQL array literal string representation,
// e.g. {0.1,0.2,0.3}.
func FormatFloat64Array(values []float64) string {
	var b strings.Builder
	b.WriteByte('{')
	for i, v := range values {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(strconv.FormatFloat(v, 'g', -1, 64))
	}
	b.WriteByte('}')
	return b.String()
}
