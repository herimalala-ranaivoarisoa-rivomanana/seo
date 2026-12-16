# SEO Intelligence Platform

Multi-tenant SaaS for technical SEO, crawling, keyword intelligence, AEO/GEO
visibility and human-in-the-loop AI automation.

- **Architecture:** [`ARCHITECTURE.md`](ARCHITECTURE.md) (living document, kept in sync after every phase).
- **Product scope:** [`SPEC.md`](SPEC.md).

**Current status — Phase 9 (Stabilization & Production) complete:** all modules
implemented and validated — SEO fundamentals, technical SEO & crawler,
e-commerce/SaaS SEO, AEO/GEO & entity SEO, SEO data engineering (GSC/GA4 sync,
analytics, scheduled reports), AI automation (provider-agnostic LLM routing,
internal MCP servers, 7 specialized agents, DAG workflows with human-in-the-loop
approvals), unified SaaS platform (executive dashboard, recommendation center,
notifications, billing/quotas), full E2E + resilience/security suite.

**Verification (post Phase 9):**
- `pnpm build` — 14/14 tasks
- `pnpm typecheck` — 24/24 tasks
- `pnpm turbo run test --concurrency=2` — 24/24 tasks, 277 tests passed
- Playwright E2E journey — 1/1 passed (register → project + website → crawl → audit → recommendation approval → HITL gate)

---

## Prerequisites

- **Node.js ≥ 22**, **pnpm 12.29.0** (`corepack enable` — matches `packageManager` in the root `package.json` and all Dockerfiles)
- **Docker + Docker Compose v2**
- A PostgreSQL-compatible database and Redis for integration tests (use `pnpm db:up`)

---

## Quick start (local development)

```bash
cp .env.example .env          # dev defaults work out of the box
pnpm install
pnpm db:up                    # postgres + redis + minio (healthchecks)
pnpm --filter @seo/prisma exec prisma migrate dev   # initial migration (dev)
pnpm db:seed                  # RBAC roles/permissions
pnpm build
pnpm test                     # turbo: unit + integration (DB/Redis-gated suites)
pnpm dev                      # turbo dev (api :4000, web :3000, worker health :4100)
```

- **Web app:** http://localhost:3000 → register creates your first organization (OWNER).
- **API:** http://localhost:4000/api/v1 · Swagger UI: http://localhost:4000/api/docs
- **Worker health:** http://localhost:4100/health
- **MinIO console:** http://localhost:9001 (`minioadmin` / `minioadmin`)

---

## Full stack via Docker Compose (production)

```bash
cp .env.example .env
# REQUIRED: set real JWT_SECRET and ENCRYPTION_MASTER_KEY in .env before starting
# the app profile. Production compose services have NO defaults and refuse to start
# without them:
#   JWT_SECRET: any ≥32-char secret
#   ENCRYPTION_MASTER_KEY: 32-byte base64, e.g. `openssl rand -base64 32`
docker compose --profile app up --build -d   # postgres/redis/minio + migrate + api + worker + web
docker compose --profile edge up -d nginx    # optional reverse proxy on :80
```

Run the production smoke check:

```bash
./scripts/verify-prod.sh   # validates /api/v1/health, worker :4100/health, web :3000
                             # and security headers (directly + via the edge proxy)
```

---

## Environment configuration

See [`.env.example`](.env.example). Grouped below for reference:

### Required (production)
| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Signing secret for access tokens (≥ 32 chars). Required; no default in production. |
| `ENCRYPTION_MASTER_KEY` | AES-256-GCM key for at-rest credential encryption (32-byte base64). Required; no default. |

### Optional — external integrations (explicit `unconfigured`/demo state when unset; nothing is fabricated)
| Variable | Purpose |
|---|---|
| `OPENROUTER_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_COMPATIBLE_API_KEY` | LLM provider routing (agents/GEO). Without any key, agents fail explicitly instead of fabricating output. |
| `OPENAI_COMPATIBLE_BASE_URL` | Base URL for OpenAI-compatible/LLM gateway (default `https://api.openai.com/v1`). |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_OAUTH_REDIRECT_URI` | Google Search Console / GA4 OAuth connect. |
| `PAGESPEED_API_KEY` | Google PageSpeed Insights lab data (degraded explicitly when unset). |
| `SHOPIFY_*` / `WORDPRESS_*` | CMS catalog adapters (credential-based). |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PRICE_*` | Stripe checkout/portal/webhook. Without these, billing runs in explicit sandbox mode. |
| `EMAIL_WEBHOOK_URL` / `EMAIL_WEBHOOK_SECRET` | Notification email transport. Without it, in-app notifications only. |

---

## Testing

```bash
pnpm db:up                                       # infra for integration suites
pnpm --filter @seo/prisma exec prisma migrate deploy
pnpm db:seed
pnpm turbo run test --concurrency=2              # unit + integration (DB/Redis-gated suites)
```

Suites covering authentication, RBAC guards and multi-tenant isolation
(`organizationId`) run against real PostgreSQL/Redis when
`DATABASE_URL` / `REDIS_URL` are set, and are skipped otherwise.

Playwright E2E (SPEC §6 journey): register → ECOMMERCE + LOCAL project +
website → crawl completion → technical audit → Recommendation Center
approval + audit log → HITL workflow approval gate:

```bash
pnpm --filter @seo/web exec playwright test
```

---

## Workspace layout

| Path | Contents |
|---|---|
| `apps/api` (`@seo/api`) | NestJS API — all domain modules (auth/RBAC, crawling, technical SEO, keywords, CMS integrations, AEO/GEO/entities, analytics/reports, AI/LLM routing, agents, workflows+HITL, billing, notifications, recommendations, dashboard) |
| `apps/web` (`@seo/web`) | Next.js App Router — dashboard, project/website SEO views, AI & Automation (agents, MCP explorer, workflows), Recommendation Center, notifications, Settings, E2E suite (`apps/web/e2e/`) |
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

---

## Migration / seeding

```bash
pnpm --filter @seo/prisma exec prisma migrate deploy   # apply pending migrations
pnpm db:seed                                            # RBAC roles/permissions + core workflow templates
```

---

## Backup & security checklist (production)

- [ ] `JWT_SECRET` and `ENCRYPTION_MASTER_KEY` are real, high-entropy values (never the dev defaults).
- [ ] `.env` is not committed; production secrets injected via your secret manager.
- [ ] Database backups scheduled (PostgreSQL `pg_dump` / point-in-time recovery).
- [ ] MinIO bucket `pgdata`-equivalent asset storage backed up (named volumes persist across container recreation).
- [ ] `ENCRYPTION_MASTER_KEY` backed up offline — losing it makes encrypted credentials undecryptable.
- [ ] `docker compose --profile app --profile edge up --build -d` builds cleanly.
- [ ] `./scripts/verify-prod.sh` passes (health endpoints + security headers).
- [ ] Refresh tokens are stored as SHA-256 hashes; rotating `ENCRYPTION_MASTER_KEY` invalidates stored credentials (users re-login).

---

## Modules implemented (Phases 0–9)

1. **Foundations** — monorepo, Docker Compose infra, Prisma tenant extension, RBAC, NestJS API, Next.js app, BullMQ worker.
2. **SEO Fundamentals** — projects/websites, crawl graph/tree, indexability rules, keyword research/intent/targets.
3. **Technical SEO & Crawler** — SSRF-safe crawler, robots/sitemap, Playwright rendering, audit rules, PageSpeed lab-vs-CrUX, structured data.
4. **E-commerce & SaaS SEO** — Shopify/WP sync, page classifier, competitors, backlinks, content clusters/briefs.
5. **AEO, GEO & Entity SEO** — grounded AI search, entity registry/graph/consistency.
6. **SEO Data Engineering** — GSC/GA4 OAuth sync, analytics read models, anomaly detection, PDF/CSV/XLSX reporting.
7. **AI SEO Automation & MCP** — LLM routing, 5 MCP servers (20 tools), 7 specialized agents, DAG workflows + HITL.
8. **Unified SaaS Platform** — executive dashboard, recommendation center, notifications, billing/quotas, settings.
9. **Stabilization & Production** — E2E + resilience/security suite, Docker hardening, operator README, smoke-check script.