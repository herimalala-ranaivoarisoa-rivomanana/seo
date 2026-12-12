#!/usr/bin/env bash
# First-time local setup: env file, dependencies, infra, migration, seed.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example (adjust secrets before production use)"
fi

export DATABASE_URL="${DATABASE_URL:-postgresql://seo:seo_dev@localhost:5432/seo?schema=public}"

corepack enable >/dev/null 2>&1 || true
pnpm install
docker compose up -d postgres redis minio
echo "Waiting for PostgreSQL..."
until docker compose exec -T postgres pg_isready -U seo -d seo >/dev/null 2>&1; do sleep 2; done
pnpm --filter @seo/prisma exec prisma migrate dev
pnpm build
pnpm db:seed
echo "Setup complete. Run 'pnpm dev' to start api (:4000), web (:3000) and worker."
