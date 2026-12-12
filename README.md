# SEO Intelligence Platform

Multi-tenant SaaS for technical SEO, crawling, keyword intelligence, AEO/GEO
visibility and human-in-the-loop AI automation. Architecture: see
[`ARCHITECTURE.md`](ARCHITECTURE.md) (Phase 0, validated). Product scope:
[`SPEC.md`](SPEC.md).

**Current status — Phase 1 (Foundations):** Turborepo/pnpm monorepo, Docker
Compose infrastructure (PostgreSQL, Redis/BullMQ, MinIO), Prisma schema +
tenant extension + RBAC seed, NestJS API (`/api/v1`, Swagger, auth,
organizations, RBAC guards), BullMQ worker foundation, Next.js web app
(login/register, dashboard, organization switcher), unit/integration tests, CI.

## Prerequisites

- Node.js ≥ 20 (22 recommended), pnpm 9 (`corepack enable`)
- Docker + Docker Compose v2

## Quick start (local development)

```bash
cp .env.example .env            # dev defaults work out of the box
pnpm install
pnpm db:up                      # postgres + redis + minio (healthchecks)
pnpm --filter @seo/prisma exec prisma migrate dev   # initial migration (dev)
pnpm db:seed                    # RBAC roles/permissions
pnpm build
pnpm test
pnpm dev                        # turbo dev (api :4000, web :3000, worker health :4100)
```

- Web app: http://localhost:3000 → register creates your first organization.
- API: http://localhost:4000/api/v1 · Swagger UI: http://localhost:4000/api/docs
- MinIO console: http://localhost:9001 (`minioadmin` / `minioadmin`)

## Full stack via Docker Compose

```bash
cp .env.example .env
docker compose --profile app up --build -d   # postgres/redis/minio + migrate + api + worker + web
docker compose --profile edge up -d nginx    # optional reverse proxy on :80
```

## Workspace layout

| Path | Contents |
|---|---|
| `apps/api` (`@seo/api`) | NestJS API — auth, users, organizations, RBAC guards, health |
| `apps/web` (`@seo/web`) | Next.js App Router — login/register, dashboard, org switcher |
| `apps/worker` (`@seo/worker`) | BullMQ worker foundation (all queues, health endpoint) |
| `packages/prisma` (`@seo/prisma`) | Prisma schema, `$extends` tenant extension, RBAC seed |
| `packages/validators` (`@seo/validators`) | Shared Zod DTO/MCP schemas |
| `packages/crypto` (`@seo/crypto`) | AES-256-GCM, scrypt passwords, HS256 JWT |
| `packages/llm` (`@seo/llm`) | Provider-agnostic LLM abstraction + prompt sanitizer |
| `packages/types` (`@seo/types`) | Permissions, roles, queue names, API types |
| `packages/ui` (`@seo/ui`) | Shared React primitives (shadcn-style) |
| `packages/config` (`@seo/config`) | Shared TypeScript configs |

## Testing

```bash
pnpm db:up                                       # infra for integration suites
pnpm --filter @seo/prisma exec prisma migrate deploy
pnpm db:seed
pnpm test                                        # turbo: unit + integration (DB/Redis-gated)
```

Suites covering authentication, RBAC guards and multi-tenant isolation
(`organizationId`) run against real PostgreSQL/Redis when `DATABASE_URL` /
`REDIS_URL` are set (as in CI), and are skipped otherwise.

## Environment

See [`.env.example`](.env.example). Production requires real `JWT_SECRET`
(≥ 32 chars) and `ENCRYPTION_MASTER_KEY` (base64, 32 bytes) — the API fails
fast at boot when they are missing.
