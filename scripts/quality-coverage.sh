#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .quality
rm -f .quality/coverage-summary.json apps/api/coverage.out apps/ai/coverage.xml \
  apps/web/coverage/lcov.info apps/web/coverage/coverage-summary.json

(cd apps/web && VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-2}" bun run test:coverage)
if [[ -n ${KU_SPOT_TEST_DATABASE_URL:-} ]]; then
  echo 'Go coverage includes PostgreSQL integration tests.'
else
  echo 'Go coverage excludes PostgreSQL integration tests (KU_SPOT_TEST_DATABASE_URL is unset).'
fi
(cd apps/api && go test -race -count=1 -covermode=atomic -coverpkg=./... -coverprofile=coverage.out ./...)
(cd apps/ai && uv run --locked pytest --cov=ku_spot_ai --cov-branch \
  --cov-report=xml:coverage.xml --cov-report=term-missing)
python3 scripts/quality_reports.py coverage
