#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
mkdir -p .quality
rm -f .quality/lint-audit-summary.{json,md}
statuses=()
run_audit() {
  local name=$1 dir=$2 status=0
  shift 2
  echo "Running $name"
  rm -f ".quality/$name.json"
  (cd "$dir" && "$@") > ".quality/$name.json" 2> ".quality/$name.stderr.log" || status=$?
  statuses+=("$name:$status")
}

run_audit web-eslint-audit apps/web bun run --silent lint:audit --format json
run_audit web-knip apps/web bun run --silent audit:deadcode --reporter json
go_lint=(golangci-lint)
if ! command -v golangci-lint >/dev/null; then
  go_lint=(go run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.15.0)
fi
echo 'Running api-golangci-audit'
rm -f .quality/api-golangci-audit.json
go_status=0
(cd apps/api && "${go_lint[@]}" run -c .golangci.audit.yml \
  --output.text.path= --output.json.path="$root/.quality/api-golangci-audit.json") \
  > .quality/api-golangci-audit.stderr.log 2>&1 || go_status=$?
statuses+=("api-golangci-audit:$go_status")
run_audit ai-ruff-audit apps/ai uv run --locked ruff check \
  --select E,F,I,UP,B,C90,SIM,S,PERF,RET,ARG --ignore E501 --output-format json src tests
run_audit ai-pyright-audit apps/ai uv run --locked pyright --outputjson
python3 "$root/scripts/quality_reports.py" lint "${statuses[@]}"
