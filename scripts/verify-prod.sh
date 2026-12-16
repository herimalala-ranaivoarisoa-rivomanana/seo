#!/usr/bin/env bash
# Production smoke check (Phase 9): health endpoints + security headers.
#
# Usage:
#   ./scripts/verify-prod.sh
#   API_URL=http://localhost:4000/api/v1 WEB_URL=http://localhost:3000 \
#   WORKER_URL=http://localhost:4100 EDGE_URL=http://localhost:80 \
#   ./scripts/verify-prod.sh
#
# Worker health: tried directly over HTTP first; when the worker port is
# not published (docker deployment), falls back to `docker compose exec`.
# Exits non-zero when any check fails.

set -u

API_URL="${API_URL:-http://localhost:4000/api/v1}"
WEB_URL="${WEB_URL:-http://localhost:3000}"
WORKER_URL="${WORKER_URL:-http://localhost:4100}"
EDGE_URL="${EDGE_URL:-http://localhost:80}"
FAIL=0

check_status() {
  local name="$1" url="$2" expected="$3"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url" || echo 000)"
  if [ "$code" = "$expected" ]; then
    echo "PASS ${name} -> ${code} ${url}"
  else
    echo "FAIL ${name} -> got ${code}, want ${expected} (${url})"
    FAIL=1
  fi
}

check_header() {
  local name="$1" url="$2" header="$3"
  if curl -sI --max-time 10 "$url" | grep -qi "^${header}:"; then
    echo "PASS header ${header} on ${name}"
  else
    echo "FAIL header ${header} missing on ${name} (${url})"
    FAIL=1
  fi
}

check_absent_header() {
  local name="$1" url="$2" header="$3"
  if curl -sI --max-time 10 "$url" | grep -qi "^${header}:"; then
    echo "FAIL header ${header} must be absent on ${name} (${url})"
    FAIL=1
  else
    echo "PASS header ${header} absent on ${name}"
  fi
}

echo "== Health endpoints =="
check_status "api health" "${API_URL}/health" 200
check_status "web login page" "${WEB_URL}/login" 200
check_status "edge api health" "${EDGE_URL}/api/v1/health" 200
check_status "edge web login" "${EDGE_URL}/login" 200

if curl -s --max-time 5 "${WORKER_URL}/health" >/dev/null 2>&1; then
  check_status "worker health" "${WORKER_URL}/health" 200
elif docker compose exec -T worker wget -qO- http://localhost:4100/health >/dev/null 2>&1; then
  echo "PASS worker health (via docker compose exec)"
else
  echo "FAIL worker health unreachable (${WORKER_URL}/health and docker exec both failed)"
  FAIL=1
fi

echo "== Security headers =="
for header in "x-content-type-options" "x-frame-options" "referrer-policy"; do
  check_header "api" "${API_URL}/health" "$header"
  check_header "web" "${WEB_URL}/login" "$header"
  check_header "edge" "${EDGE_URL}/login" "$header"
done
check_absent_header "api" "${API_URL}/health" "x-powered-by"

if [ "$FAIL" -eq 0 ]; then
  echo "verify-prod: ALL CHECKS PASSED"
else
  echo "verify-prod: FAILURES DETECTED"
fi
exit "$FAIL"
