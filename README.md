# SEO Intelligence Platform

Multi-tenant SaaS for technical SEO, crawling, keyword intelligence, AEO/GEO
visibility and human-in-the-loop AI automation. Architecture: see
[`ARCHITECTURE.md`](ARCHITECTURE.md) (living document, kept in sync after every phase). Product scope:
[`SPEC.md`](SPEC.md).

**Current status — Phase 7 (AI SEO Automation & MCP) complete:** all seven
modules implemented and validated — SEO fundamentals, technical SEO &
crawler, e-commerce/SaaS SEO, AEO/GEO & entity SEO, SEO data engineering
(GSC/GA4 sync, analytics, scheduled reports), and AI automation
(provider-agnostic LLM routing, internal MCP servers, 7 specialized agents,
DAG workflows with human-in-the-loop approvals). 256 tests green.
Next: Phase 8 (unified SaaS platform, billing/quotas).

## Prerequisites

- Node.js ≥ 22, pnpm 12.29.0 (`corepack enable` — matches `packageManager` in the root `package.json` and all Dockerfiles)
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
# Required for the app profile: set real JWT_SECRET and ENCRYPTION_MASTER_KEY
# (32-byte base64, e.g. `openssl rand -base64 32`) in .env — the production
# compose services deliberately have NO defaults and refuse to start without them.
docker compose --profile app up --build -d   # postgres/redis/minio + migrate + api + worker + web
docker compose --profile edge up -d nginx    # optional reverse proxy on :80
```

## Workspace layout

| Path | Contents |
|---|---|
| `apps/api` (`@seo/api`) | NestJS API — all domain modules (auth/RBAC, crawling, technical SEO, keywords, CMS integrations, AEO/GEO/entities, analytics/reports, AI/LLM routing, agents, workflows+HITL) |
| `apps/web` (`@seo/web`) | Next.js App Router — dashboard, project/website SEO views, AI & Automation (agents, MCP explorer, workflows) |
| `apps/worker` (`@seo/worker`) | BullMQ worker — crawler, CMS/Google sync, AI visibility, agents + DAG workflows, health endpoint |
| `packages/prisma` (`@seo/prisma`) | Prisma schema, `$extends` tenant extension, RBAC seed |
| `packages/validators` (`@seo/validators`) | Shared Zod DTO/MCP schemas |
| `packages/crypto` (`@seo/crypto`) | AES-256-GCM, scrypt passwords, HS256 JWT |
| `packages/llm` (`@seo/llm`) | Provider-agnostic LLM abstraction + prompt sanitizer |
| `packages/mcp` (`@seo/mcp`) | Internal MCP servers (20 tools: crawler, GSC, keywords, CMS, analytics) + 7-agent catalog |
| `packages/google-adapters` (`@seo/google-adapters`) | Google Search Console / GA4 clients + OAuth |
| `packages/cms-adapters` (`@seo/cms-adapters`) | Shopify / WordPress catalog adapters |
| `packages/ai-search` (`@seo/ai-search`) | Grounded AI-search providers (Perplexity/Gemini/OpenRouter/ChatGPT Search) |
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
