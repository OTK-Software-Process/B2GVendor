#!/usr/bin/env bash
# DAST: OWASP ZAP against a throwaway, offline copy of the stack.
#
#   docker/security/dast.sh [output-dir]        (default: docs/security-reports/raw)
#
# Run from the repo root with Docker running (Git Bash on Windows works). Needs Node and
# the Backend dependencies (cd Backend && npm ci) for the seeding step.
#   1. starts compose project "b2gdast" (mongo, backend, frontend) with
#      docker/security/docker-compose.dast.yml: production mode, its own database, no
#      route to the internet (no email, AI or outside services), staff two-step sign-in off
#   2. seeds it: the perf data set and a signed-in Super Admin session (Backend/tests/dast/seed.ts)
#   3. writes the ZAP plan (docker/security/zap-plan.mjs) and runs ZAP on the stack's
#      internal network: every API route, a spider of the website, passive + active scans
#   4. copies zap-report.html/.json/.md to the output dir and removes the project, its data
#      and the temporary files (the session token never leaves the temporary folder).
# KEEP=1 leaves the stack running afterwards for a look around.
set -euo pipefail

ZAP_IMAGE="zaproxy/zap-stable:2.17.0"
PROJECT="b2gdast"
OUT="${1:-docs/security-reports/raw}"
export DAST_MONGO_PORT="${DAST_MONGO_PORT:-27517}"
mkdir -p "$OUT"

winpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else (cd "$1" && pwd); fi; }
WORK="${DAST_WORK:-$(mktemp -d)}"
mkdir -p "$WORK/out"
chmod 777 "$WORK" "$WORK/out" 2>/dev/null || true

DAST_MFA_KEY="$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))")"
export DAST_MFA_KEY
compose=(docker compose -p "$PROJECT" -f docker-compose.yml -f docker/security/docker-compose.dast.yml)

cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then
    "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -f "$WORK/state.json" "$WORK/plan.yaml"
}
trap cleanup EXIT

echo "1/4 Starting the throwaway stack ($PROJECT)..."
"${compose[@]}" up -d --build mongo backend frontend

echo "    waiting for the API..."
for _ in $(seq 1 60); do
  if "${compose[@]}" exec -T backend wget -qO- http://localhost:4000/health >/dev/null 2>&1; then break; fi
  sleep 3
done
"${compose[@]}" exec -T backend wget -qO- http://localhost:4000/health >/dev/null

echo "2/4 Seeding test data..."
(cd Backend && npx tsx tests/dast/seed.ts "mongodb://127.0.0.1:${DAST_MONGO_PORT}/b2g-dast-perf" "$(winpath "$WORK")/state.json")

echo "3/4 Writing the ZAP plan and scanning (up to about an hour)..."
node docker/security/zap-plan.mjs "$(winpath "$WORK")/state.json" "$(winpath "$WORK")/plan.yaml"
set +e
MSYS_NO_PATHCONV=1 docker run --rm --network "${PROJECT}_internal" \
  -v "$(winpath "$WORK"):/zap/wrk:rw" "$ZAP_IMAGE" \
  zap.sh -cmd -silent -autorun /zap/wrk/plan.yaml 2>&1 | tee "$WORK/out/zap-run.log"
status=${PIPESTATUS[0]}
set -e

echo "4/4 Collecting the reports..."
mkdir -p "$OUT"
if ! cp "$WORK/out/zap-report.html" "$WORK/out/zap-report.json" "$WORK/out/zap-report.md" "$OUT"/; then
  echo "Could not copy the reports to $OUT; they are still in $WORK/out" >&2
  [ "$status" -eq 0 ] && status=1
fi
# The run log without the session cookie (the token never leaves the temporary folder).
grep -vE "Cookie|__Host-" "$WORK/out/zap-run.log" > "$OUT/zap-run.log" || true
echo "ZAP exit code: $status. Reports in $OUT"
exit "$status"
