COMPOSE = docker compose
DEV = $(COMPOSE) -f compose.yaml -f compose.dev.yaml
QUALITY = $(COMPOSE) -p ku-spot-quality -f compose.quality.yaml
GOLANGCI_LINT_VERSION = 2.15.0
GOOSE = go run github.com/pressly/goose/v3/cmd/goose@v3.30.1

.PHONY: env up dev logs ps down check check-compose check-web check-api check-ai format smoke smoke-outage migration-create migrate migrate-down migrate-redo migrate-status

env:
	@for dir in . apps/web apps/api apps/ai; do if [ ! -f "$$dir/.env" ]; then cp "$$dir/.env.example" "$$dir/.env" || exit; fi; done

up:
	$(COMPOSE) up --build -d --wait --wait-timeout 150

dev:
	$(DEV) up --build --watch

logs:
	$(COMPOSE) logs --tail=100

ps:
	$(COMPOSE) ps

down:
	$(DEV) down --remove-orphans

check-compose:
	$(COMPOSE) config --quiet
	$(DEV) config --quiet
	$(QUALITY) --profile scanner config --quiet

check-web:
	cd apps/web && bun install --frozen-lockfile && bun run format:check && bun run lint && bun run audit:deadcode && bun run typecheck && bun run test && API_BASE_URL=http://127.0.0.1:8080 bun run build

check-api:
	cd apps/api && test -z "$$(gofmt -l cmd docs internal)" && go mod verify && go vet ./... && (if [ "$$(golangci-lint version --short 2>/dev/null)" = "$(GOLANGCI_LINT_VERSION)" ]; then \
		golangci-lint run; \
	else \
		go run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v$(GOLANGCI_LINT_VERSION) run; \
	fi) && go test -race ./... && go build ./...

check-ai:
	cd apps/ai && uv lock --check && uv sync --locked && uv run --locked ruff format --check . && uv run --locked ruff check . && uv run --locked pyright && uv run --locked pytest && uv run --locked python -c 'from ku_spot_ai.main import app_factory; app_factory()'

check: check-compose check-web check-api check-ai

format:
	cd apps/web && bun run format
	cd apps/api && gofmt -w cmd docs internal
	cd apps/ai && uv run --locked ruff format .

smoke:
	@scripts/smoke.sh

smoke-outage:
	@scripts/smoke.sh --ai-outage

migration-create:
	@test -n "$(NAME)" || { echo "Usage: make migration-create NAME=describe_change"; exit 1; }
	cd apps/api && $(GOOSE) -dir migrations create "$(NAME)" sql

migrate:
	cd apps/api && if ! find migrations -name '*.sql' | grep -q .; then echo "No migrations to apply."; exit 0; fi; \
		override="$${MIGRATION_DATABASE_URL:-}"; \
		set -a; if [ -f .env ]; then . ./.env; fi; \
		GOOSE_DRIVER=postgres GOOSE_DBSTRING="$${override:-$${MIGRATION_DATABASE_URL:-$$DATABASE_URL}}" $(GOOSE) -dir migrations up

migrate-down:
	cd apps/api && \
		override="$${MIGRATION_DATABASE_URL:-}"; \
		set -a; if [ -f .env ]; then . ./.env; fi; \
		GOOSE_DRIVER=postgres GOOSE_DBSTRING="$${override:-$${MIGRATION_DATABASE_URL:-$$DATABASE_URL}}" $(GOOSE) -dir migrations down

migrate-redo:
	cd apps/api && \
		override="$${MIGRATION_DATABASE_URL:-}"; \
		set -a; if [ -f .env ]; then . ./.env; fi; \
		GOOSE_DRIVER=postgres GOOSE_DBSTRING="$${override:-$${MIGRATION_DATABASE_URL:-$$DATABASE_URL}}" $(GOOSE) -dir migrations redo

migrate-status:
	cd apps/api && \
		override="$${MIGRATION_DATABASE_URL:-}"; \
		set -a; if [ -f .env ]; then . ./.env; fi; \
		GOOSE_DRIVER=postgres GOOSE_DBSTRING="$${override:-$${MIGRATION_DATABASE_URL:-$$DATABASE_URL}}" $(GOOSE) -dir migrations status

.PHONY: quality-up quality-down quality-coverage quality-audit quality-scan quality-report

quality-up:
	$(QUALITY) up -d --wait --wait-timeout 300

quality-down:
	$(QUALITY) down

quality-coverage:
	@scripts/quality-coverage.sh

quality-audit:
	@scripts/quality-lint-audit.sh

quality-scan:
	@scripts/sonar-scan.sh

quality-report:
	@python3 scripts/sonar-export.py

.PHONY: seed-demo seed-demo-reset seed-demo-clean
export PRESENTER_EMAIL
seed-demo seed-demo-reset seed-demo-clean:
	cd apps/api || exit 1; \
		presenter="$$PRESENTER_EMAIL"; \
		override_db="$${SEED_DATABASE_URL:-}"; \
		set -a; if [ -f .env ]; then . ./.env; fi; \
		S3_ENDPOINT="$${S3_ENDPOINT:-http://127.0.0.1:9000}"; \
		S3_REGION="$${S3_REGION:-us-east-1}"; \
		S3_BUCKET="$${S3_BUCKET:-ku-spot-media}"; \
		S3_ACCESS_KEY_ID="$${S3_ACCESS_KEY_ID:-kuspot-minio}"; \
		S3_SECRET_ACCESS_KEY="$${S3_SECRET_ACCESS_KEY:-kuspot-minio-local}"; \
		S3_USE_PATH_STYLE="$${S3_USE_PATH_STYLE:-true}"; \
		S3_AUTO_CREATE_BUCKET="$${S3_AUTO_CREATE_BUCKET:-true}"; \
		DATABASE_URL="$${override_db:-$$DATABASE_URL}" go run ./cmd/seed \
			--dataset ../../seeds/demo/dataset.json \
			--images-dir ../../seeds/demo/images \
			$(if $(filter seed-demo-clean,$@),--clean-only,$(if $(filter seed-demo-reset,$@),--reset) $(if $(filter true 1,$(WITH_AI)),--with-ai) --presenter-email "$$presenter") \
			$(if $(filter true 1,$(ALLOW_NON_LOCAL)),--allow-non-local)
