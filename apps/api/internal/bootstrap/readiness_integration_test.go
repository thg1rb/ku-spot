package bootstrap

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	platform "github.com/thg1rb/ku-spot/apps/api/internal/platform/http"
)

type healthyReadinessGateway struct{}

func (healthyReadinessGateway) Check(context.Context) error { return nil }

func TestSchemaReadinessPostgres(t *testing.T) {
	db, dsn := testDatabaseWithURL(t)
	app := platform.NewServer(db, healthyReadinessGateway{})
	runGoose := func(direction string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Minute)
		defer cancel()
		command := exec.CommandContext(ctx, "go", "run", "github.com/pressly/goose/v3/cmd/goose@v3.30.1", "-dir", "migrations", direction)
		command.Dir = "../.."
		command.Env = append(os.Environ(), "GOOSE_DRIVER=postgres", "GOOSE_DBSTRING="+dsn)
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("goose %s: %v\n%s", direction, err, strings.ReplaceAll(string(output), dsn, "[database URL]"))
		}
	}

	ready := func(status int, dbState string) {
		t.Helper()
		result := send(t, app, "GET", "/readyz", "")
		result.want(t, status, `"db":"`+dbState+`"`)
		result.want(t, status, `"ai":"ok"`)
	}
	ready(200, "ok")
	runGoose("down")
	ready(503, "unavailable")
	send(t, app, "GET", "/healthz", "").want(t, 200, `"status":"ok"`)
	ready(503, "unavailable")
	runGoose("up")
	ready(200, "ok")
}
