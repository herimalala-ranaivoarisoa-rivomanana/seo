#!/usr/bin/env bash
# Regenerates Prisma client types and fetches the OpenAPI document from a
# running API (ADR-008). Shared DTO types live in @seo/validators (Zod) —
# this script only refreshes generated artifacts, never hand-edited sources.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm --filter @seo/prisma exec prisma generate

API_URL="${BACKEND_URL:-http://localhost:4000}/api/docs-json"
mkdir -p docs/api
if curl -fsS "$API_URL" -o docs/api/openapi.json 2>/dev/null; then
  echo "Wrote docs/api/openapi.json from $API_URL"
else
  echo "API not reachable at $API_URL — start it with 'pnpm dev' and re-run." >&2
  exit 1
fi
