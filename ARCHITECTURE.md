# ARCHITECTURE.md — SEO Intelligence Platform (SaaS Multi-Tenant)

**Phase 9 — Stabilization & Production** | Status: **Complete & Validated** | Source spec: `SPEC.md` | Last synced after Phase 9 (commits Phase 8 + Phase 9 stabilization): full E2E Playwright journey (register → ECOMMERCE/LOCAL project + website → crawl completion → technical audit → Recommendation Center approval + audit log → HITL workflow approval gate), resilience & security tests (Phase 8 multi-tenant isolation on billing/notifications/dashboard; SSRF policy blocks localhost/private/metadata hosts and re-validates redirect targets per hop; BullMQ idempotent enqueue + transient retry; graceful degradation → explicit 503 when LLM/Stripe credentials unconfigured), production Docker hardening (`docker compose --profile app --profile edge config` valid, pnpm@12.29.0 aligned across all Dockerfiles, no defaults for JWT_SECRET/ENCRYPTION_MASTER_KEY in production), `scripts/verify-prod.sh` smoke-check (health endpoints + security headers), comprehensive operator README. No new schema migration; Prisma models reused.

> **Canonical companion files** (same content, single source of truth — do not duplicate edits here):
>
> | Artifact | File |
> |---|---|
> | Complete Prisma schema (all models, relations, indexes, enums) | [`packages/prisma/prisma/schema.prisma`](packages/prisma/prisma/schema.prisma) |
> | C4 — Context (Mermaid) | [`docs/architecture/c4-context.mmd`](docs/architecture/c4-context.mmd) |
> | C4 — Container (Mermaid) | [`docs/architecture/c4-container.mmd`](docs/architecture/c4-container.mmd) |
> | C4 — Component (Mermaid) | [`docs/architecture/c4-component.mmd`](docs/architecture/c4-component.mmd) |
> | C4 — Deployment (Mermaid) | [`docs/architecture/c4-deployment.mmd`](docs/architecture/c4-deployment.mmd) |
> | ADR-001 … ADR-009 | [`docs/adr/`](docs/adr/) |

---

## Changelog / Implementation Progress

| Phase | Scope | Status | Key artifacts |
|---|---|---|---|
| **Phase 0** — Analysis & Architecture | Global architecture, C4 diagrams, complete Prisma catalogue, API contracts, monorepo blueprint, ADR-001…009 | **Validated** (2026-12-11, commit `5f9c5ad`) | This file; `docs/architecture/*.mmd`; `docs/adr/`; `packages/prisma/prisma/schema.prisma` |
| **Phase 1** — Project Foundations | Turborepo + pnpm monorepo, Docker Compose infra (PostgreSQL, Redis/BullMQ, MinIO) with healthchecks, Prisma initial migration + `$extends` tenant/soft-delete extension + RBAC seed, NestJS API (`/api/v1`, Swagger, auth, organizations, RBAC guards), BullMQ worker foundation, Next.js login/register + organization switcher, CI + tests | **Implemented & Validated** (commits `49773c9`, `0edd1a1`) | `docker-compose.yml`; `apps/api`, `apps/web`, `apps/worker`; `packages/prisma` (migration `20261211184409_init`); `.github/workflows/ci.yml` |
| **Phase 2** — Module 1: SEO Fundamentals | Projects/Websites CRUD, Crawl Visualizer read APIs, Indexability Analyzer, Keyword Research Manager (intent classification, groups, page targets); frontend project/website views, visualizer, indexability inspector, keyword manager. **Stack upgrade included**: Next.js 16.5, React 19.3, NestJS 12 ESM, TypeScript 7 (api: 6.0.3), Zod 4, BullMQ 6, async `params` | **Implemented & Validated** (commit `b0c6e8d`) | `apps/api/src/{projects,websites,crawl,indexability,keywords}`; routes under `/projects/**`; migration `20261213033927_phase2_module1` (`PageLink`, `KeywordTarget`, page indexability fields) |
| **Phase 3** — Module 2: Technical SEO & Crawler | Async BFS crawler (SSRF protection, robots.txt, sitemaps, optional Playwright rendering, dedupe, rate limiting, pause/resume/cancel via BullMQ + pollable session status), Technical & On-Page Audit Engine (25 rules, scored `SeoAudit`, persisted `SeoIssue` workflow, PageSpeed CWV lab-vs-field with degraded state), Structured Data Analyzer (JSON-LD/Microdata/RDFa, 14 Schema.org types); frontend crawl control panel, technical dashboard (Recharts), issue inspector, structured-data inspector | **Implemented & Validated** (commit `6d7c51b`; 141 tests green) | `apps/worker/src/crawler/*`; `apps/api/src/{crawling,technical-seo,structured-data}`; routes `…/technical`, `…/technical/issues`, `…/structured-data` |
| **Phase 5** — Module 4: AEO, GEO & Entity SEO | AEO readiness analyzer (Q&A/definitions/lists/tables/citations/intent coverage heuristics, explicitly framed as internal readiness scores); multi-provider AI search (`@seo/ai-search`: Perplexity, Gemini, OpenRouter `:online`, ChatGPT Search) with AES-256-GCM credentials, monitored prompt sets, BullMQ visibility checks, mention/citation extraction and daily trend aggregates — explicit demo state when unconfigured; Entity Registry + extraction from structured data, knowledge graph, consistency alerts, sameAs/Wikidata identifiers | **Implemented & Validated** (191 tests green) | `packages/ai-search`; `apps/api/src/{aeo,ai-search,entities}`; `apps/worker/src/ai-visibility`; routes `/ai-visibility`, `…/aeo`, `/entities`; migrations `20261215074532_phase5_aeo_geo_entity`, `20261215074802_phase5_openrouter_engine` |
| **Phase 6** — Module 5: SEO Data Engineering | GSC + GA4 OAuth integrations (encrypted credentials, token refresh, health-verified connect, explicit unconfigured states), incremental BullMQ syncs with idempotent upserts and quota handling into `Search*`/`Ga4*` tables; Analytics read models (series, queries/pages, period comparison with winning/losing/emerging/striking-distance/cannibalization, GA4 organic overview); explainable rolling-baseline anomaly detection (Z-score/% thresholds → `SeoIssue` + `Notification`); multi-format reporting (PDF/CSV/XLSX to MinIO, presigned downloads, BullMQ-repeatable schedules); project-type harmonization (`LOCAL` LocalBusiness prioritization in technical audit) | **Implemented & Validated** (223 tests green) | `packages/google-adapters`; `apps/api/src/analytics`, `apps/api/src/reports`; `apps/worker/src/sync/google-sync.service.ts`; routes `…/analytics`, `/projects/[id]/reports`; migrations `20261215100814_phase6_data_engineering` |
| **Phase 7** — Module 6: AI SEO Automation & MCP | Provider-agnostic LLM layer (`@seo/llm`: OpenRouter/Claude/OpenAI-compatible routing, encrypted credentials ADR-009, Zod structured output with retries, token/cost accounting, timeout race, prompt-injection fencing); internal MCP servers in `@seo/mcp` (20 tools across Crawler/GSC/Keyword/CMS/Analytics, Zod schemas, RBAC fail-closed, audit-logged writes, CMS mutations propose-only behind HITL); 7 specialized agents (grounding via real MCP tools, structured tool-calling loop, persisted steps in `AgentExecution`, verifiable `Recommendation` rows); DAG workflow engine (`Workflow`/`WorkflowExecution`/`WorkflowStepExecution`) with conditionals, retries, pause/resume, 5 core templates, mandatory `WorkflowApproval` before/after diffs, CMS apply only post-approval, rollback via reverse proposals; AI & Automation frontend (Agents, MCP Explorer, Workflows/HITL) | **Implemented & Validated** (256 tests green) | `packages/llm` (structured/cost/timeout), `packages/mcp` (servers + agent catalog); `apps/api/src/ai`, `apps/api/src/agents`, `apps/api/src/workflows`; `apps/worker/src/agent`, `apps/worker/src/workflow`; routes `/projects/[id]/ai-automation/{agents,mcp-tools,workflows}`; migration `20261215110000_phase7_llm_providers` |
| **Phase 9** — Stabilization & Production | Full E2E Playwright journey (register → ECOMMERCE/LOCAL project + website → crawl completion → technical audit → Recommendation Center approval + audit log → HITL workflow approval gate); resilience & security tests (Phase 8 multi-tenant isolation on billing/notifications/dashboard; SSRF policy blocks localhost/private/metadata hosts and re-validates redirect targets per hop; BullMQ idempotent enqueue + transient retry; graceful degradation → explicit 503 when LLM/Stripe unconfigured); production Docker hardening (`docker compose --profile app --profile edge config` valid, pnpm@12.29.0 aligned across all Dockerfiles, production secrets without defaults/fail-fast), `scripts/verify-prod.sh` smoke-check (health endpoints + security headers); operator README | **Complete & Validated** (277 tests green + E2E journey green) | `apps/web/e2e/journey.spec.ts`; `apps/worker/test/phase9-resilience.spec.ts`; `apps/api/test/integration/phase9.spec.ts`; `scripts/verify-prod.sh`; no schema migration required (Phase 9 reuses pre-existing models); README `README.md` |
| **Phase 4** — Module 3: E-commerce & SaaS SEO | Page-type classification + tailored e-commerce audits, Product SEO optimizer; Shopify (OAuth/token) + WordPress (Application Password) adapters with AES-256-GCM credentials, worker sync import, human-approved metadata changes (before/after snapshots); SaaS intent-to-conversion mapping + cannibalization/gap detection; Content Strategy (clusters, topic authority, briefs, editorial calendar, link suggestions), Competitor Analysis (measured crawls + positioning gaps), Backlinks (import/overview/lost detection); `@seo/cms-adapters` package | **Implemented & Validated** (173 tests green) | `packages/cms-adapters`; `apps/api/src/{integrations,ecommerce,saas,content,competitors,backlinks}`; `apps/worker/src/sync`; routes `…/ecommerce`, `…/saas`, `/projects/[id]/content`, `/competitors`, `/backlinks`, `/integrations`; migration `20261214224801_phase4_module3` |

---

## 1. GLOBAL ARCHITECTURE

### 1.1 High-Level Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           SEO INTELLIGENCE PLATFORM                          │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐    ┌──────────┐  │
│  │   Frontend   │    │   Backend    │    │   Workers    │    │  Infra   │  │
│  │  (Next.js)   │◄──►│  (NestJS)    │◄──►│  (BullMQ)    │    │ (Docker) │  │
│  └──────────────┘    └──────────────┘    └──────────────┘    └──────────┘  │
│         │                   │                   │                   │       │
│         ▼                   ▼                   ▼                   ▼       │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │                    SHARED INFRASTRUCTURE LAYER                        │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐   │  │
│  │  │PostgreSQL│ │  Redis   │ │  MinIO   │ │  OpenAPI │ │  Logs    │   │  │
│  │  │(Prisma)  │ │(BullMQ)  │ │(S3/Files)│ │(Swagger) │ │(Structured)│  │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘   │  │
│  └──────────────────────────────────────────────────────────────────────┘  │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 1.2 Architectural Patterns

| Pattern | Application |
|---------|-------------|
| **Modular Monolith** | NestJS modules with strict boundaries (Controller → Service → Adapter) |
| **Multi-Tenant Isolation** | `organizationId` on every tenant-scoped entity + Prisma `$extends` query extension injecting the org filter ([ADR-002](docs/adr/002-multi-tenancy-strategy.md), [ADR-007](docs/adr/007-prisma-extension-rbac.md)) |
| **Event-Driven Async** | BullMQ queues on Redis for every long-running operation — crawl, audit, sync, agents, workflows, reports — with idempotency keys, retry/backoff and dead-letter queue ([ADR-003](docs/adr/003-async-processing-bullmq.md)) |
| **Adapter Pattern** | External systems (GSC, GA4, Shopify, WordPress, PageSpeed, LLM providers) behind interfaces; BullMQ workers are the only callers |
| **Human-in-the-Loop** | DAG workflow engine; `APPROVAL` steps pause execution, persist before/after previews, and block CMS mutations until a human approves ([ADR-005](docs/adr/005-human-in-the-loop-workflows.md)) |
| **CQRS-lite** | Write models are transactional; dashboard/report read paths use aggregated/indexed queries over the same PostgreSQL store |
| **No fake features** | Every UI anomaly/recommendation carries explanation + technical proof + proposed solution (`SeoIssue.description` / `technicalProof` / `solution`); unconfigured integrations surface an explicit disconnected state, never hard-coded demo data (SPEC.md §2) |

### 1.3 Technology Stack Summary

| Layer | Technology (pinned as implemented) | Version |
|-------|------------|-------------------|
| Frontend | Next.js (App Router, async `params`/`searchParams`), React, Tailwind CSS 3.4, shadcn/ui base, TanStack Query, React Hook Form + resolvers, Recharts | Next.js **^16.5.1**, React **^19.3.1** |
| Backend | NestJS **ESM-only** on Express 5 (platform-express), strict TypeScript, Swagger/OpenAPI, RBAC guards, global exception filter, structured logs (Pino); CMS adapters extracted to `@seo/cms-adapters` (Shopify/WordPress, mockable fetch); AI search adapters in `@seo/ai-search` (Perplexity/Gemini/OpenRouter/ChatGPT Search, web-grounded only); Google data adapters in `@seo/google-adapters` (GSC/GA4 + OAuth); report exporters pdfkit + exceljs, storage @aws-sdk/client-s3; enhanced `@seo/llm` (structured Zod output, cost accounting, timeout race) + internal MCP servers in `@seo/mcp` (5 servers, 20 tools, RBAC/audit) powering 7 agents and the DAG workflow engine | `@nestjs/*` **^12.6.3** (`@nestjs/swagger` **^12.1.3**), Express 5.3 |
| Language | TypeScript | **^7.0.2** everywhere except `apps/api` **^6.0.3** (`@nestjs/swagger@12.1.3` peers `^5.5.0 \|\| ^6.0.0`) |
| Database | PostgreSQL + Prisma ORM — pinned **5.22.0** for CommonJS interop with the ESM NestJS apps and the validated `$extends` tenant extension | PostgreSQL **16-alpine** (see note), Prisma/@prisma/client **5.22.0** (exact) |
| Queue / Cache | Redis + BullMQ (single `apps/worker` consuming all queues; crawl + CMS sync processors implemented, others are foundation processors) | Redis **8-alpine**, BullMQ **^6.7.11** (resolved 6.7.14), ioredis ^6.1.1 |
| Object Storage | MinIO (S3-compatible) — reports/snapshots target (crawl HTML snapshot upload not yet wired) | Chainguard `cgr.dev/chainguard/minio` + `minio-client` |
| Auth | Custom JWT HS256 via `@seo/crypto` (scrypt passwords, rotating refresh sessions in DB) + RBAC guards; **no NextAuth** | — |
| Validation | Zod 4 (shared schemas in `packages/validators`, reused by DTOs and MCP tools) | **^4.6.7** |
| API Docs | OpenAPI 3.1 generated from NestJS, Swagger UI at `/api/docs` ([ADR-008](docs/adr/008-api-versioning-contracts.md)) | 3.1 |
| Testing | Vitest 2.1.9 unit + integration suites for Prisma/Redis/BullMQ/Nest HTTP (141 tests at Phase 3); Playwright E2E not yet adopted | ^2.1.9 |
| Infra | Turborepo + pnpm workspaces (package manager **pnpm 12.29.0**), root `docker-compose.yml` + per-app Dockerfiles + Nginx reverse proxy (profile `edge`), Node ≥ 22 | Turborepo ^2.11.14, Nginx 1.31-alpine |

> **PostgreSQL note:** the stack is pinned to `postgres:16-alpine` because the existing `pgdata` volume was initialized by PostgreSQL 16 (a 17.x server refuses a 16 data directory: *database files are incompatible with server*). Moving to 17 requires destroying/recreating the volume (`docker compose down -v`) and re-running migrations + seed.

### 1.4 Module Map (SPEC.md §5 → codebase)

| SPEC module | Backend module (actual path) | Worker (actual) | Frontend route | Status |
|---|---|---|---|---|
| 1 SEO Fundamentals (UX) | `apps/api/src/projects`, `apps/api/src/websites`, `apps/api/src/crawl` (visualizer reads), `apps/api/src/indexability`, `apps/api/src/keywords` | `apps/worker` crawl queue (real BFS crawler since Phase 3) | `/projects`, `/projects/[projectId]`, `…/websites/[websiteId]/crawl`, `…/indexability`, `/projects/[projectId]/keywords` | **Implemented** (Phase 2) |
| 2 Technical SEO & Crawler | `apps/api/src/crawling` (orchestration), `apps/api/src/technical-seo` (audit rules + CWV), `apps/api/src/structured-data` (Schema.org validator) | `apps/worker/src/crawler/*` — SSRF protection, robots.txt, sitemap parsing, Playwright rendering, HTML/structured-data extraction | `…/websites/[websiteId]/technical` (dashboard + crawl control), `…/technical/issues`, `…/structured-data` | **Implemented** (Phase 3) |
| 3 E-commerce & SaaS SEO | `apps/api/src/ecommerce`, `apps/api/src/saas`, `apps/api/src/integrations`, `apps/api/src/content`, `apps/api/src/competitors`, `apps/api/src/backlinks` | `apps/worker` sync queue — real Shopify/WordPress import (`src/sync/cms-sync.service.ts`); crawl queue reused for competitor domains | `…/ecommerce`, `…/saas`, `/projects/[id]/content`, `/competitors`, `/backlinks`, `/integrations` | **Implemented** (Phase 4) |
| 4 AEO / GEO / Entity SEO | `apps/api/src/aeo`, `apps/api/src/ai-search`, `apps/api/src/entities` (+ `apps/api/src/structured-data` from Phase 3) | `apps/worker` ai-visibility queue — real grounded checks (`src/ai-visibility/ai-visibility.service.ts`); parser AEO signals in `src/crawler/html-parser.service.ts` | `/projects/[id]/ai-visibility`, `…/websites/[id]/aeo`, `/projects/[id]/entities` | **Implemented** (Phase 5) |
│   │   ├── agent/                    # AgentService (Module 6): grounding + LLM↔MCP loop, persisted steps/recommendations
│   │   └── workflow/                 # WorkflowService (Module 6): DAG engine, HITL pause/resume, rollback (graph.ts mirrors API helpers)
| 5 SEO Data Engineering | `apps/api/src/analytics`, `apps/api/src/reports`, `apps/api/src/integrations` (Google connect) | `apps/worker` sync queue — GSC/GA4 incremental processors (`src/sync/google-sync.service.ts`); report generation processor hosted in `apps/api` (`ReportsQueueService`) | `…/websites/[id]/analytics`, `/projects/[id]/reports`, anomaly alerts banner/feed | **Implemented** (Phase 6) |
| 6 AI Automation & MCP | `apps/api/src/ai` (LLM router + MCP explorer), `apps/api/src/agents`, `apps/api/src/workflows` | `apps/worker` agent queue (`AgentService`: grounding + structured tool loop) + workflow queue (`WorkflowService`: DAG, HITL pause/resume, rollback) | `/projects/[id]/ai-automation/agents`, `/mcp-tools`, `/workflows` (approval queue + diffs) | **Implemented** (Phase 7) |
| 7 SaaS Platform | `apps/api/src/auth`, `users`, `organizations`, `integrations` + `apps/api/src/billing` (plans/quota/Stripe), `apps/api/src/notifications`, `apps/api/src/recommendations`, `apps/api/src/dashboard` | `apps/worker` notification triggers inside crawl/sync/workflow services (no new queues) | Unified shell (sidebar/header/bell/breadcrumbs) + `/dashboard` executive, `/recommendations`, `/notifications`, `/settings/{profile,organization,members,permissions,api-credentials,billing}` | **Implemented** (Phase 8) |

**Implemented backend modules** (`apps/api/src`): `auth`, `users`, `organizations`, `projects`, `websites`, `crawl` (read-back visualizer), `crawling` (session orchestration + BullMQ producer), `indexability`, `keywords`, `technical-seo`, `structured-data`, `integrations` (encrypted CMS credentials + approval-gated metadata changes), `ecommerce` (page classification + product optimizer), `saas` (intent mapping), `content` (clusters/briefs/calendar), `competitors` (measured compare), `backlinks` (import/overview/lost), `aeo` (readiness heuristics), `ai-search` (providers/prompts/checks/dashboard), `entities` (registry/graph/consistency), `analytics` (GSC/GA4 read models, anomaly detection; notifications moved to `notifications` in Phase 8), `reports` (PDF/CSV/XLSX exporters, MinIO storage, scheduled generation), `ai` (LLM router: encrypted provider credentials, catalog, live ping; MCP explorer endpoints), `agents` (7-agent catalog seeded per project, trigger + execution trace), `workflows` (5 core templates, CRUD, execute, HITL approvals approve/reject, rollback), `billing` (plan tiers/limits, live usage service, global `QuotaGuard` → 402, Stripe adapter w/ sandbox-unconfigured mode), `notifications` (feed/filters/unread/mark-all, pluggable email adapter), `recommendations` (org-wide inbox, accept/reject/defer/assign/complete/verify + AuditLog), `dashboard` (executive aggregation w/ explicit disconnected sources), `health`, plus `common/` (guards, filters, pipes, interceptors, logger, seo helpers), `config/`, `prisma/`. Shared pure logic: `common/seo/page-classifier.ts`, `keywords/intent-classifier.ts`, `technical-seo/audit-rules.ts`, `structured-data/schema-validator.ts`.

**Implemented worker** (`apps/worker`, single BullMQ application; ESM): `src/crawler/` (`crawler.service.ts` BFS orchestration, `ssrf-protection.service.ts`, `robots-txt.service.ts`, `sitemap.service.ts`, `fetcher.service.ts`, `playwright.service.ts`, `html-parser.service.ts`) wired into the `crawl` queue, and `src/sync/cms-sync.service.ts` wired into the `sync` queue (Shopify/WordPress import via `@seo/cms-adapters`) and `src/ai-visibility/ai-visibility.service.ts` wired into the `ai-visibility` queue (grounded provider checks via `@seo/ai-search`, mention/citation extraction, daily aggregates), and `src/sync/google-sync.service.ts` wired into the `sync` queue (incremental GSC/GA4 upserts with token refresh + quota handling), and `src/agent/agent.service.ts` wired into the `agent` queue (grounding via `@seo/mcp` tools, structured LLM tool-calling loop, persisted steps + `Recommendation` rows, token/cost accounting) and `src/workflow/workflow.service.ts` wired into the `workflow` queue (DAG execution with conditionals/retries, APPROVAL pause/resume, post-approval CMS apply, rollback proposals); remaining queue (`audit`) currently runs the validated foundation processor until its phase lands. Report generation runs as an API-hosted BullMQ processor (`apps/api/src/reports/reports-queue.service.ts`) sharing the `report` queue. Notification triggers (Module 7) fire inside existing processors: crawl completion (`CRAWL_COMPLETED` broadcast), Google sync failure (`INTEGRATION_SYNC_FAILED` broadcast), and workflow APPROVAL pause (`WORKFLOW_APPROVAL_PENDING` to OWNER/ADMIN members) — all best-effort (never fail the main job). Encrypted credential decryption happens in-process only (ADR-009).

**The 7 specialized agents** (SPEC.md §5 Module 6, Phase 7): Technical SEO, Keyword Research, Content SEO, Competitor Analysis, E-commerce SEO, GEO, SEO Strategy — modelled by `Agent.type` (`AgentType` enum), defined once in the shared catalog (`@seo/mcp` `AGENT_CATALOG` with system prompts, allowed MCP tools and grounding steps), seeded per project by `AgentsModule`, and executed by the worker `agent` queue. Agents may only call their catalogued MCP tools (least-privilege permissions derived per tool) and persist verifiable `Recommendation` rows.

---

## 2. C4 DIAGRAMS (MERMAID)

> Identical Mermaid sources are versioned in `docs/architecture/*.mmd` (linked above).

### 2.1 Context Diagram (Level 1)

```mermaid
C4Context
title System Context — SEO Intelligence Platform

Person(user, "SEO Professional / Agency", "Manages projects, runs audits, reviews recommendations")
Person(developer, "Platform Developer", "Extends platform via MCP tools & workflows")

System_Boundary(b0, "SEO Intelligence Platform") {
    System(frontend, "Web Application", "Next.js + React — Dashboard, Crawl Visualizer, Keyword Manager, AI Agents UI")
    System(backend, "API & Core Services", "NestJS — REST API, Auth, Multi-tenancy, Business Logic")
    System(workers, "Async Workers", "apps/worker — BullMQ: real BFS crawler (Phase 3); sync/agent/workflow processors planned with foundation handlers today")
}

System_Ext(gsc, "Google Search Console", "OAuth — Search performance data, sitemaps, indexing")
System_Ext(ga4, "Google Analytics 4", "OAuth — Traffic, conversions, revenue attribution")
System_Ext(shopify, "Shopify", "OAuth — Product/page import, metadata updates (with approval)")
System_Ext(wp, "WordPress", "REST API — Content import, SEO metadata updates (with approval)")
System_Ext(llm, "LLM Providers", "OpenRouter / Claude / OpenAI — AI Agents, Content Generation, Analysis")
System_Ext(psi, "PageSpeed Insights", "API — Core Web Vitals (Lab & CrUX field data)")
System_Ext(perplexity, "Perplexity / Gemini / ChatGPT Search", "API — GEO visibility tracking")

Rel(user, frontend, "HTTPS", "Dashboard, Reports, Approvals")
Rel(developer, backend, "HTTPS + API Key", "MCP Tool Registration, Webhooks")
Rel(frontend, backend, "HTTPS /api/v1", "REST API, WebSocket (realtime)")
Rel(backend, workers, "Redis/BullMQ", "Job Queues (crawl, sync, agents, workflows)")
Rel(workers, gsc, "HTTPS/OAuth", "Incremental Search Performance Sync")
Rel(workers, ga4, "HTTPS/OAuth", "Analytics Data Ingestion")
Rel(workers, shopify, "HTTPS/OAuth", "Product/Page Import & Controlled Updates")
Rel(workers, wp, "HTTPS/REST", "Content Import & Controlled Updates")
Rel(workers, llm, "HTTPS", "AI Agent Execution, Content Analysis")
Rel(workers, psi, "HTTPS", "Core Web Vitals Collection")
Rel(workers, perplexity, "HTTPS", "GEO Brand Visibility Checks")
Rel(backend, frontend, "HTTPS", "Server Components, API Responses")
```

### 2.2 Container Diagram (Level 2)

```mermaid
C4Container
title Container Diagram — SEO Intelligence Platform (post Phase 3)

Container_Boundary(frontend_b, "Frontend — apps/web (Next.js 16.5 App Router)") {
    Container(web_app, "Web App", "Next.js 16.5, React 19.3, TypeScript 7", "TanStack Query, Tailwind, shadcn/ui base, Recharts")
    Container(api_client, "API Client", "TypeScript, Zod 4", "Typed fetch helpers in lib/api.ts")
}

Container_Boundary(backend_b, "Backend — apps/api (NestJS 12 ESM)") {
    Container(api_gateway, "API Gateway", "NestJS 12, Express 5, Swagger", "REST /api/v1, Global Guards, RFC7807 Filter, Pino")
    Container(auth_module, "Auth + Users + Organizations", "NestJS, JWT rotation", "Register/login/refresh, RBAC memberships")
    Container(tenant_module, "Multi-Tenancy", "Prisma $extends (5.22.0)", "OrganizationId injection, soft-delete rewrite, audit")
    Container(projects_module, "Projects & Websites", "NestJS, Prisma", "CRUD, discovered pages, crawl tree")
    Container(seo_fundamentals, "SEO Fundamentals", "NestJS, Prisma", "Crawl visualizer reads, Indexability Analyzer, Keyword Research")
    Container(crawling_module, "Crawling Orchestration", "NestJS, BullMQ producer", "Start/pause/resume/cancel sessions")
    Container(technical_seo, "Technical SEO + Structured Data", "NestJS, PageSpeed API", "Audit engine + CWV (lab vs field), Schema.org validation")
    Container(integrations_module, "CMS Integrations", "NestJS, @seo/cms-adapters", "Shopify/WP encrypted credentials, approval-gated metadata changes")
    Container(ecommerce_module, "E-commerce + SaaS Engines", "NestJS, Prisma", "Page classification, tailored audits, product optimizer, intent mapping")
    Container(content_module, "Content + Competitors + Backlinks", "NestJS, Prisma", "Clusters/briefs/calendar, measured compare, backlink import/analytics")
    Container(ai_geo_module, "AEO + AI Visibility + Entities", "NestJS, @seo/ai-search", "Readiness heuristics, grounded GEO checks, entity registry/graph")
    Container(analytics_module, "Analytics + Anomaly Detection", "NestJS, @seo/google-adapters", "GSC/GA4 read models, period comparison, rolling Z-score alerts + notifications")
    Container(reports_module, "Reports Engine", "NestJS, pdfkit/exceljs, MinIO S3", "PDF/CSV/XLSX generation, scheduled repeatable jobs, presigned downloads")
    Container(agents_module, "Agents + LLM Router", "NestJS, @seo/llm, @seo/mcp", "7-agent catalog, model routing (encrypted providers), execution trigger/trace")
    Container(workflows_module, "Workflows + HITL", "NestJS, DAG templates", "5 core workflows, execution history, human approval gate (diffs, rollback)")
    Container(billing_module, "Billing, Quotas & Notifications", "NestJS, Stripe adapter, email adapter", "Plan tiers + QuotaGuard (402), usage, notifications feed + triggers, recommendation center")
}

Container_Boundary(workers_b, "Worker — apps/worker (single BullMQ application)") {
    Container(worker, "Worker", "TypeScript 7 ESM, BullMQ 6, Cheerio", "crawl BFS + CMS sync import + AI visibility checks implemented; other queues foundation processors")
    Container(health_server, "Worker Health", "node:http :4100", "GET /health with Redis ping")
}

ContainerDb(postgres, "PostgreSQL", "PostgreSQL 16-alpine, Prisma 5.22.0", "Multi-tenant schema, migrations, seed")
ContainerDb(redis, "Redis", "Redis 8-alpine", "BullMQ 6 queues, cache, sessions")
ContainerDb(minio, "MinIO (Chainguard)", "S3-compatible", "Reports target (snapshot upload planned)")

Rel(web_app, api_gateway, "HTTPS/REST", "API Calls")
Rel(api_gateway, postgres, "Prisma", "Read/Write")
Rel(api_gateway, redis, "BullMQ producer", "Enqueue crawl:session")
Rel(api_gateway, minio, "S3 SDK", "Presigned URLs (planned)")
Rel(api_gateway, psi, "HTTPS", "PageSpeed Insights (degraded without key)")
Rel(auth_module, postgres, "Prisma", "Users, Sessions, Roles")
Rel(tenant_module, postgres, "PrismaExtension", "OrganizationId Enforcement")
Rel(worker, redis, "BullMQ consumer", "Queues: crawl (real), others foundation")
Rel(worker, postgres, "Prisma (tenant-scoped)", "WebsitePage, CrawlResult, PageLink, StructuredDataAnalysis")
Rel(worker, psi, "HTTPS", "Not used by crawler (API-side CWV)")
Rel(worker, llm, "HTTPS", "Planned agent processor (Phase 7)")
Rel(worker, gsc, "HTTPS/OAuth", "Planned GSC/GA4 sync processors (Phase 6)")
Rel(integrations_module, worker, "BullMQ sync queue", "sync:shopify / sync:wordpress jobs")
Rel(ai_geo_module, worker, "BullMQ ai-visibility queue", "ai-visibility:check jobs (grounded providers only)")
Rel(analytics_module, worker, "BullMQ sync queue", "sync:gsc / sync:ga4 incremental jobs")
Rel(reports_module, minio, "S3 PutObject + presigned GET", "report files in MinIO")
Rel(reports_module, analytics_module, "DI (read models)", "report data aggregation")
    Rel(agents_module, worker, "BullMQ agent queue", "agent:execute jobs")
    Rel(workflows_module, worker, "BullMQ workflow queue", "workflow:execute/resume/rollback jobs")
    Rel(workflows_module, agents_module, "DI (DAG AGENT nodes)", "agent executions inside workflows")
    Rel(billing_module, postgres, "Prisma read/write", "plans, usage counters, notifications, recommendations")
    Rel(worker, billing_module, "DB notifications", "crawl/sync/approval triggers write Notification rows")
Rel(integrations_module, shopify, "HTTPS + encrypted token", "Catalog import + approved metadata writes only")
Rel(integrations_module, wp, "HTTPS REST + App Password", "Catalog import + approved metadata writes only")
```

### 2.3 Component Diagram — Core Modules (Level 3)

```mermaid
C4Component
title Component Diagram — Backend Modules (post Phase 3)

Container_Boundary(backend, "Backend — apps/api (NestJS 12 modules)") {
    Component(projects_ctrl, "ProjectsController", "projects/", "CRUD + nested websites + audit summary")
    Component(websites_ctrl, "WebsitesController", "websites/", "CRUD, discovered pages, crawl tree")
    Component(crawl_ctrl, "CrawlVisualizerController", "crawl/", "Graph/tree/sessions/results reads")
    Component(crawling_ctrl, "CrawlingController", "crawling/", "Start/pause/resume/cancel")
    Component(crawling_svc, "CrawlingService + Queue", "crawling/", "Session lifecycle, BullMQ enqueue")
    Component(indexability, "IndexabilityController/Service", "indexability/", "Rules engine evaluation + persisted issues")
    Component(keywords_ctrl, "KeywordResearchController", "keywords/", "Keywords, groups, targets, classify, bulk")
    Component(classifier, "IntentClassifier", "keywords/intent-classifier.ts", "Pure explainable intent rules")
    Component(technical_ctrl, "TechnicalSeoController", "technical-seo/", "Audit run/latest/history, issues, performance")
    Component(audit_engine, "AuditRulesEngine", "technical-seo/audit-rules.ts", "25 pure on-page/technical rules + scoring")
    Component(pagespeed, "PageSpeedService", "technical-seo/pagespeed.service.ts", "CWV lab (Lighthouse) vs field (CrUX), degraded state")
    Component(structured_ctrl, "StructuredDataController", "structured-data/", "Schema.org validation endpoints")
    Component(schema_validator, "SchemaValidator", "structured-data/schema-validator.ts", "14 types: required/recommended/eligible/mismatch")
    Component(auth_ctrl, "AuthController + TokenService", "auth/", "Register/login/refresh rotation/logout/me")
    Component(users_svc, "UsersService", "users/", "Profile + memberships")
    Component(orgs_ctrl, "OrganizationsController", "organizations/", "Orgs, members, roles, permissions, usage")
    Component(guards, "JwtAuthGuard + OrganizationGuard + RbacGuard", "common/guards/", "Auth, tenant membership, permission checks")
    Component(prisma_svc, "PrismaService", "prisma/", "Base + tenant clients, withOrganization ALS scope")
    Component(integrations_ctrl, "IntegrationsController", "integrations/", "Connect/status/sync, catalog, metadata changes + approval gate")
    Component(cms_adapters, "ShopifyAdapter + WordPressAdapter", "@seo/cms-adapters", "Mockable fetch, 429 Retry-After handling, OAuth/token flows")
    Component(ecommerce_ctrl, "EcommerceController", "ecommerce/", "Tailored audits, overview, product optimizer")
    Component(page_classifier, "PageClassifier", "common/seo/page-classifier.ts", "Homepage/Category/Product/Brand/Collection/Filtered + SaaS kinds")
    Component(saas_ctrl, "SaasController", "saas/", "Overview/audit + Keyword→Intent→Page→Goal matrix")
    Component(content_ctrl, "ContentController", "content/", "Clusters, authority, briefs, calendar, link suggestions")
    Component(competitors_ctrl, "CompetitorsController", "competitors/", "CRUD, measured domain crawls, compare")
    Component(backlinks_ctrl, "BacklinksController", "backlinks/", "Import (dedupe), overview, lost detection")
    Component(aeo_ctrl, "AeoController", "aeo/", "Live evaluation + persisted AEO audit (ContentAnalysis + AEO_* issues)")
    Component(aeo_rules, "AeoRulesEngine", "aeo/aeo-rules.ts", "Pure readiness scoring (direct answer/Q&A/definitions/lists/tables/citations/intent)")
    Component(ai_ctrl, "AiSearchController", "ai-search/", "Providers (encrypted connect), prompts, checks, dashboard, trends")
    Component(ai_providers, "AiSearchProviders", "@seo/ai-search", "Perplexity/Gemini/OpenRouter/ChatGPT-Search grounded adapters")
    Component(entities_ctrl, "EntitiesController", "entities/", "Registry CRUD, extraction, graph, relationships, consistency, mentions")
    Component(consistency, "EntityConsistencyChecks", "entities/entity-consistency.ts", "Pure identifier/duplicate/description/mention alerts")
    Component(analytics_ctrl, "AnalyticsController", "analytics/", "GSC series/tables/comparison, GA4 overview, anomaly detect/feed, notifications")
    Component(anomaly_rules, "AnomalyRulesEngine", "analytics/anomaly-rules.ts", "Pure rolling-baseline Z-score/% thresholds with proof")
    Component(reports_ctrl, "ReportsController", "reports/", "Generate/list/download, schedules CRUD")
    Component(report_processor, "ReportProcessor (API-hosted Worker)", "reports/reports-queue.service.ts", "BullMQ repeatable schedules + on-demand generation")
    Component(exporters, "ReportExporters", "reports/exporters.ts", "CSV/XLSX (exceljs)/PDF (pdfkit) renderers")
    Component(storage_svc, "StorageService", "reports/storage.service.ts", "MinIO/S3 put + presigned GET (aws-sdk)")
    Component(llm_router, "LlmRouterService", "ai/llm-router.service.ts", "OpenRouter/Claude/OpenAI-compatible routing, encrypted credentials, live ping")
    Component(mcp_ctrl, "McpController", "ai/mcp.controller.ts", "MCP tools explorer: catalog + interactive tool calls under caller RBAC")
    Component(agents_ctrl, "AgentsController", "agents/", "7-agent catalog, trigger execution, persisted trace viewer")
    Component(workflows_ctrl, "WorkflowsController", "workflows/", "DAG CRUD/execute, HITL approval queue approve/reject, rollback")
    Component(workflow_graph, "WorkflowGraph (pure)", "workflows/workflow-graph.ts", "Definition validation, condition evaluation, branch selection")
    Component(billing_ctrl, "BillingController", "billing/", "plans, usage, subscription, checkout/portal/webhook")
    Component(quota_guard, "QuotaGuard (global)", "billing/quota.guard.ts", "@RequireQuota enforcement -> HTTP 402 with upgrade guidance")
    Component(notif_svc, "NotificationsService", "notifications/", "emit() + feed/unread/mark-all; pluggable email adapter (noop/webhook)")
    Component(recs_ctrl, "RecommendationsController", "recommendations/", "org-wide inbox; accept/reject/defer/assign/complete/verify + AuditLog")
    Component(dash_ctrl, "DashboardController", "dashboard/", "executive aggregation with explicit disconnected/demo sources")
}

Rel(projects_ctrl, websites_ctrl, "REST nesting", "POST/GET /projects/:id/websites")
Rel(websites_ctrl, crawl_ctrl, "shared service", "GET /websites/:id/crawl-tree")
Rel(crawling_ctrl, crawling_svc, "DI", "enqueue crawl:session")
Rel(crawling_svc, redis, "BullMQ", "Queue crawl")
Rel(indexability, prisma_svc, "DI", "tenant reads")
Rel(keywords_ctrl, classifier, "pure fn", "auto-classify on create")
Rel(technical_ctrl, audit_engine, "pure fn", "evaluateAuditPage")
Rel(technical_ctrl, pagespeed, "DI", "CWV fetch (degraded w/o key)")
Rel(structured_ctrl, schema_validator, "pure fn", "validateSchemas")
Rel(auth_ctrl, users_svc, "DI", "profile")
Rel(orgs_ctrl, prisma_svc, "DI", "memberships")
Rel(integrations_ctrl, cms_adapters, "package", "health/catalog/metadata via adapters")
Rel(integrations_ctrl, redis, "BullMQ", "enqueue sync jobs")
Rel(ecommerce_ctrl, page_classifier, "pure fn", "classify + persist pageType")
Rel(saas_ctrl, page_classifier, "pure fn", "SaaS page kinds + intent matrix")
Rel(competitors_ctrl, crawling_svc, "DI", "shadow-website competitor crawls")
Rel(content_ctrl, classifier, "pure fn", "brief generation from keyword intent")
Rel(aeo_ctrl, aeo_rules, "pure fn", "evaluateAeoPage")
Rel(ai_ctrl, ai_providers, "package", "grounded search via authorized APIs only")
Rel(ai_ctrl, redis, "BullMQ", "enqueue ai-visibility:check")
Rel(entities_ctrl, consistency, "pure fn", "checkConsistency")
Rel(analytics_ctrl, anomaly_rules, "pure fn", "evaluateAnomalies")
Rel(reports_ctrl, report_processor, "DI", "enqueue + repeatable schedules")
Rel(report_processor, exporters, "pure fns", "render PDF/CSV/XLSX")
Rel(report_processor, storage_svc, "DI", "upload + presign")
Rel(reports_ctrl, analytics_ctrl, "DI (shared read models)", "report data aggregation")
Rel(llm_router, prisma_svc, "DI + decrypt", "organization LLM credentials (AES-256-GCM)")
Rel(mcp_ctrl, llm_router, "package @seo/mcp", "tool catalog + RBAC-scoped calls")
Rel(agents_ctrl, redis, "BullMQ", "enqueue agent:execute")
Rel(workflows_ctrl, workflow_graph, "pure fns", "validate definition DAG")
Rel(workflows_ctrl, redis, "BullMQ", "enqueue workflow:execute/resume/rollback")
Rel(quota_guard, billing_ctrl, "package billing", "usage snapshot per gated request")
Rel(notif_svc, prisma_svc, "DI", "notification rows + best-effort email dispatch")
Rel(recs_ctrl, prisma_svc, "DI + AuditLog", "transition state machine + audit entries")
Rel(dash_ctrl, prisma_svc, "DI (read models)", "org-wide executive aggregation")
Rel(guards, prisma_svc, "DI", "membership + permissions")
Rel(projects_ctrl, prisma_svc, "DI", "tenant CRUD")
Rel(websites_ctrl, prisma_svc, "DI", "tenant CRUD")
```

### 2.4 Deployment Diagram

```mermaid
C4Deployment
title Deployment Diagram — Docker Compose (root docker-compose.yml)

Deployment_Node(docker_host, "Docker Host / Kubernetes Cluster", "Linux") {
    Container(frontend, "Web — apps/web", "Next.js 16.5", "Port 3000")
    Container(backend, "API — apps/api", "NestJS 12 ESM", "Port 4000")
    Container(worker, "Worker — apps/worker", "BullMQ 6 + Chromium", "Queues: crawl + CMS/Google sync + AI visibility + agent + workflow (real), audit foundation; health :4100")
    Container(migrate, "Migrate job", "Prisma 5.22", "profile app: migrate deploy + seed")
    Container(db, "PostgreSQL", "postgres:16-alpine", "Port 5432, Volume: pgdata")
    Container(redis, "Redis", "redis:8-alpine", "Port 6379, Volume: redisdata")
    Container(minio, "MinIO (Chainguard)", "cgr.dev/chainguard/minio", "Ports 9000/9001, Volume: miniodata")
    Container(nginx, "Nginx", "nginx:1.31-alpine (profile edge)", "Ports 80/443, reverse proxy")
}

Rel(nginx, frontend, "HTTP", "Static Assets, SSR")
Rel(nginx, backend, "HTTP", "/api/v1/*")
Rel(frontend, backend, "HTTP", "Browser API calls to NEXT_PUBLIC_API_URL")
Rel(backend, db, "TCP", "Prisma Connection Pool")
Rel(backend, redis, "TCP", "BullMQ producer, cache")
Rel(worker, redis, "TCP", "BullMQ consumer (dedicated connections)")
Rel(worker, db, "TCP", "Prisma tenant client")
Rel(backend, minio, "S3", "Report files (API processor) + presigned downloads")
Rel(migrate, db, "TCP", "migrate deploy + seed")
```

---

## 3. PRISMA SCHEMA (COMPLETE)

**Canonical file:** [`packages/prisma/prisma/schema.prisma`](packages/prisma/prisma/schema.prisma) — generator `prisma-client-js`, datasource `postgresql` via `DATABASE_URL`. The catalogue below summarizes every model, its tenant scope, relations, unique constraints and indexes exactly as declared in that file.

### 3.1 Design Principles

- **Strict Multi-Tenancy**: every tenant entity carries `organizationId` (exceptions: `User`, `Account`, `Session`, `VerificationToken`, `Role`, `Permission` — global). Composite unique constraints always start with the tenant/parent key.
- **Soft Deletes**: `deletedAt` on core entities; the Prisma client extension filters `deletedAt: null` and converts deletes to soft-deletes ([ADR-002](docs/adr/002-multi-tenancy-strategy.md)).
- **Audit Trail**: `AuditLog` (`actorId`, `action`, `entity`, `entityId`, `diff`, `metadata`) written by interceptor/extension for every mutation.
- **Optimistic Locking**: `version Int @default(1)` on `CrawlSession` and `WorkflowExecution`.
- **Indexing**: `@@index` on every foreign key and every filter/sort column used by list endpoints (status, severity, dates); `@@unique` for natural keys (URLs per website, keyword per org/project/lang/country, daily metric slices).
- **Naming**: `PascalCase` models, `camelCase` fields/relations, `snake_case` tables via `@@map`. Timestamps: `createdAt`/`updatedAt` everywhere except append-only logs/results (which use domain timestamps such as `detectedAt`, `checkedAt`, `crawledAt`).

### 3.2 Entity Catalogue

#### Core & Multi-tenancy

| Model | Tenant | Relations (FK `onDelete`) | Unique / key indexes |
|---|---|---|---|
| `User` | global | `accounts[]`, `sessions[]`, `memberships[]`, `auditLogs[]` (`UserAuditLogs`), `notifications[]` (`UserNotifications`), `approvalsRequested/Approved[]`, `seoIssuesAssigned[]`, `recommendationsAssigned[]` | `email @unique`; idx `email`, `deletedAt` |
| `Account` | global | `user → User` (Cascade) | `@@unique([provider, providerAccountId])`; idx `userId` |
| `Session` | global | `user → User` (Cascade) | `sessionToken @unique`; idx `userId`, `expires` |
| `VerificationToken` | global | — | `token @unique`; `@@unique([identifier, token])` |
| `Organization` | root | `members[]`, `projects[]`, `websites[]`, `websitePages[]`, `crawlSessions[]`, `crawlResults[]`, `seoIssues[]`, `seoAudits[]`, `keywords[]`, `keywordGroups[]`, `keywordGroupKeywords[]`, `keywordRankings[]`, `competitors[]`, `backlinks[]`, `keywordGaps[]`, `contentAnalyses[]`, `structuredDataAnalyses[]`, `searchPerformance[]`, `searchQueries[]`, `searchPages[]`, `aiVisibilityChecks[]`, `aiVisibilityResults[]`, `integrations[]`, `apiCredentials[]`, `workflows[]`, `workflowExecutions[]`, `workflowStepExecutions[]`, `workflowApprovals[]`, `agents[]`, `agentExecutions[]`, `recommendations[]`, `recommendationActions[]`, `auditLogs[]`, `subscriptions[]`, `notifications[]`, `reports[]` | `slug @unique`; idx `slug`, `plan`, `deletedAt` |
| `OrganizationMember` | org | `organization` (Cascade), `user` (Cascade), `role → Role` (Restrict) | `@@unique([organizationId, userId])`; idx `organizationId`, `userId` |
| `Role` | global | `permissions[]` (implicit m-n), `members[]` | `name @unique` (`OWNER`/`ADMIN`/`SEO_MANAGER`/`ANALYST`/`VIEWER`) |
| `Permission` | global | `roles[]` (implicit m-n) | `name @unique` (`<resource>:<action>`) |
| `Subscription` | org | `organization` (Cascade) | `stripeSubscriptionId @unique`; idx `organizationId`, `status` |
| `AuditLog` | org | `organization` (Cascade), `actor → User?` (SetNull) | idx `organizationId`, `[entity, entityId]`, `actorId`, `createdAt` |
| `Notification` | org | `organization` (Cascade), `user? → User` (Cascade) | idx `[organizationId, userId, readAt]`, `createdAt` |
| `Report` | org | `organization` (Cascade) | idx `organizationId`, `status`, `type`; `format ReportFormat[]` |

#### Projects & Crawl

| Model | Relations (FK `onDelete`) | Unique / key indexes |
|---|---|---|
| `Project` | `organization` (Cascade); `websites[]`, `crawlSessions[]`, `keywords[]`, `keywordGroups[]`, `competitors[]`, `workflows[]`, `workflowExecutions[]`, `agents[]`, `agentExecutions[]`, `recommendations[]`, `aiVisibilityChecks[]`, `aiVisibilityResults[]` | `@@unique([organizationId, name])`; idx `organizationId`, `status`, `deletedAt` |
| `Website` | `project` (Cascade), `organization` (Cascade); `pages[]`, `crawlSessions[]`, `seoIssues[]`, `seoAudits[]`, `contentAnalyses[]`, `structuredData[]`, `searchPerformance[]`, `searchQueries[]`, `searchPages[]`, `keywordRankings[]`, `recommendations[]` | `@@unique([projectId, url])`; idx `projectId`, `organizationId`, `status`, `deletedAt` |
| `WebsitePage` | `website` (Cascade), `organization` (Cascade); `crawlResults[]`, `seoIssues[]`, `contentAnalysis?`, `structuredData?`, `searchPerformance[]`, `keywordRankings[]`, `recommendations[]`; fields incl. `headings Json`, `renderType`, `hash` | `@@unique([websiteId, url])`; idx `websiteId`, `organizationId`, `statusCode`, `crawledAt`, `depth`, `deletedAt`, `hash` |
| `CrawlSession` | `website`/`organization`/`project` (Cascade); `results[]`, `issues[]`, `audits[]`; `config Json`, `stats Json`, `version` (optimistic lock) | idx `websiteId`, `organizationId`, `projectId`, `status`, `startedAt`, `deletedAt` |
| `CrawlResult` | `crawlSession`, `organization`, `page → WebsitePage` (all Cascade); `redirectChain Json`, `htmlSnapshot`/`screenshot` = MinIO keys | idx `crawlSessionId`, `organizationId`, `pageId`, `statusCode`, `crawledAt` |
| `SeoIssue` | `organization` (Cascade), `crawlSession?` (SetNull), `page?` (Cascade), `website` (Cascade), `assignee? → User` (SetNull, `SeoIssueAssignee`); `recommendations[]`; carries `description` + `technicalProof Json` + `solution` (SPEC.md §2 UX rule) | idx `organizationId`, `websiteId`, `crawlSessionId`, `pageId`, `type`, `severity`, `status`, `detectedAt` |
| `SeoAudit` | `crawlSession`, `organization`, `website` (Cascade); `score`, `breakdown Json`, `issueCounts Json` | `@@unique([crawlSessionId])`; idx `organizationId`, `websiteId`, `completedAt` |

#### SEO & Content

| Model | Relations (FK `onDelete`) | Unique / key indexes |
|---|---|---|
| `Keyword` | `organization`, `project` (Cascade); `groups[]`, `rankings[]`, `gaps[]`, `recommendations[]` | `@@unique([organizationId, projectId, term, language, country])`; idx `organizationId`, `projectId`, `intent`, `volume`, `deletedAt` |
| `KeywordGroup` | `organization`, `project` (Cascade); self `parent?`/`children[]` (`KeywordGroupHierarchy`, SetNull); `keywords[]` | `@@unique([organizationId, projectId, name])`; idx `organizationId`, `projectId`, `parentId`, `deletedAt` |
| `KeywordGroupKeyword` | `organization`, `group`, `keyword` (Cascade) — join table | `@@unique([groupId, keywordId])`; idx `organizationId`, `keywordId` |
| `KeywordRanking` | `organization`, `keyword`, `website` (Cascade); `page?` (SetNull) | `@@unique([keywordId, checkedAt])`; idx `organizationId`, `keywordId`, `websiteId`, `pageId`, `position`, `checkedAt` |
| `Competitor` | `organization`, `project` (Cascade); `backlinks[]`, `keywordGaps[]` | `@@unique([organizationId, projectId, domain])`; idx `organizationId`, `projectId`, `deletedAt` |
| `Backlink` | `organization` (Cascade), `competitor?` (SetNull) | idx `organizationId`, `competitorId`, `sourceUrl`, `targetUrl`, `status`, `lastSeen` |
| `KeywordGap` | `organization`, `competitor`, `keyword` (Cascade) | `@@unique([competitorId, keywordId])`; idx `organizationId`, `gapType` |
| `ContentAnalysis` | `page`, `organization`, `website` (Cascade); `aeoScore`, `geoScore`, `entities Json` | `@@unique([pageId])`; idx `organizationId`, `websiteId`, `analyzedAt` |
| `StructuredDataAnalysis` | `page`, `organization`, `website` (Cascade); `schemas`/`invalidSchemas`/`warnings Json` | `@@unique([pageId])`; idx `organizationId`, `websiteId`, `analyzedAt` |

#### Analytics & GEO

| Model | Relations (FK `onDelete`) | Unique / key indexes |
|---|---|---|
| `SearchPerformance` | `organization`, `website` (Cascade), `page?` (Cascade) | `@@unique([organizationId, websiteId, pageId, date, country, device, searchType])`; idx `organizationId`, `websiteId`, `pageId`, `date` |
| `SearchQuery` | `organization`, `website` (Cascade) | `@@unique([organizationId, websiteId, query, date, country, device])`; idx incl. `date`, `clicks`, `impressions` |
| `SearchPage` | `organization`, `website` (Cascade) | `@@unique([organizationId, websiteId, pageUrl, date, country, device])`; idx `organizationId`, `websiteId`, `date` |
| `AiVisibilityCheck` | `organization`, `project` (Cascade); `citations`/`competitorMentions Json` | idx `organizationId`, `projectId`, `engine`, `checkedAt` |
| `AiVisibilityResult` | `organization`, `project` (Cascade) | `@@unique([organizationId, projectId, engine, date])`; idx `organizationId`, `projectId`, `engine`, `date` |

#### Integrations & AI

| Model | Relations (FK `onDelete`) | Unique / key indexes |
|---|---|---|
| `Integration` | `organization` (Cascade); `credentials[]` | `@@unique([organizationId, type, name])`; idx `organizationId`, `type`, `status`, `deletedAt` |
| `ApiCredential` | `organization`, `integration` (Cascade); `encryptedData`/`iv`/`authTag` AES-256-GCM ([ADR-009](docs/adr/009-encrypted-api-credentials.md)) | idx `organizationId`, `integrationId`, `expiresAt`, `deletedAt` |
| `Workflow` | `organization` (Cascade), `project?` (SetNull); `executions[]`, `approvals[]`; `definition Json` (DAG) | idx `organizationId`, `projectId`, `status`, `isTemplate`, `deletedAt` |
| `WorkflowExecution` | `workflow`, `organization` (Cascade), `project?` (SetNull); `steps[]`, `approvals[]`, `agentExecutions[]`; `version` optimistic lock | idx `workflowId`, `organizationId`, `projectId`, `status`, `startedAt` |
| `WorkflowStepExecution` | `execution → WorkflowExecution` (Cascade), `organization` (Cascade); `approvals[]`; `nodeType` ∈ AGENT/MCP_TOOL/CONDITION/APPROVAL/TRANSFORM | idx `executionId`, `organizationId`, `nodeId`, `status` |
| `WorkflowApproval` | `workflow` (Cascade), `execution?` (Cascade), `organization` (Cascade), `stepExecution?` (SetNull), `requester → User` (Restrict), `approver? → User` (SetNull); `beforeState`/`afterState Json` HITL previews | idx `workflowId`, `executionId`, `organizationId`, `status`, `expiresAt` |
| `Agent` | `organization` (Cascade), `project?` (SetNull); `executions[]`; `type AgentType` (7 agents), `isSystem` built-in flag | idx `organizationId`, `projectId`, `type`, `isActive`, `deletedAt` |
| `AgentExecution` | `agent`, `organization` (Cascade), `project?` (SetNull), `workflowExecution?` (SetNull); `tokensUsed Json`, `costUsd` | idx `agentId`, `organizationId`, `projectId`, `workflowExecutionId`, `status`, `startedAt` |
| `Recommendation` | `organization` (Cascade), `project?`/`website?`/`page?`/`keyword?`/`seoIssue?` (SetNull), `assignee? → User` (SetNull, `RecommendationAssignee`); `actions[]` | idx `organizationId`, `projectId`, `websiteId`, `pageId`, `keywordId`, `seoIssueId`, `type`, `priority`, `status`, `assigneeId`, `createdAt` |
| `RecommendationAction` | `recommendation`, `organization` (Cascade) | idx `recommendationId`, `organizationId`, `type`, `status` |

### 3.3 Enums

`Plan` (FREE, STARTER, PROFESSIONAL, AGENCY) · `ReportType` (DAILY, WEEKLY, MONTHLY, CUSTOM) · `ReportFormat` (PDF, CSV, XLSX, DASHBOARD) · `ReportStatus` (PENDING, GENERATING, COMPLETED, FAILED) · `ProjectType` (ECOMMERCE, SAAS, CONTENT, LOCAL) · `ProjectStatus` (ACTIVE, ARCHIVED, MAINTENANCE) · `WebsiteType` (MAIN, SUBDOMAIN, STAGING) · `WebsiteStatus` (ACTIVE, PAUSED, ERROR) · `RenderType` (STATIC, JAVASCRIPT) · `CrawlStatus` (PENDING, RUNNING, PAUSED, COMPLETED, FAILED, CANCELLED) · `IssueCategory` (TECHNICAL, ONPAGE, CONTENT, PERFORMANCE, STRUCTURED_DATA, SECURITY) · `Severity` (CRITICAL, HIGH, MEDIUM, LOW, INFO) · `EffortLevel` (LOW, MEDIUM, HIGH) · `IssueStatus` (OPEN, IN_PROGRESS, FIXED, IGNORED, FALSE_POSITIVE) · `SearchIntent` (INFORMATIONAL, NAVIGATIONAL, COMMERCIAL, TRANSACTIONAL) · `CompetitorType` (DIRECT, INDIRECT, ASPIRATIONAL) · `LinkType` (DOFOLLOW, NOFOLLOW, UGC, SPONSORED) · `BacklinkStatus` (ACTIVE, LOST, NEW) · `GapType` (WE_RANK_THEY_DONT, THEY_RANK_WE_DONT, BOTH_RANK_DIFFERENT) · `DeviceType` (DESKTOP, MOBILE, TABLET) · `SearchType` (WEB, IMAGE, VIDEO, NEWS) · `AiEngine` (PERPLEXITY, GEMINI, CHATGPT_SEARCH, CLAUDE) · `Sentiment` (POSITIVE, NEUTRAL, NEGATIVE) · `IntegrationType` (GSC, GA4, SHOPIFY, WORDPRESS, PAGESPEED, AHREFS, SEMRUSH) · `IntegrationStatus` (PENDING, CONNECTED, ERROR, EXPIRED, DISCONNECTED) · `WorkflowStatus` (DRAFT, ACTIVE, PAUSED, ARCHIVED) · `ExecutionStatus` (PENDING, RUNNING, WAITING_APPROVAL, COMPLETED, FAILED, CANCELLED, ROLLED_BACK) · `ApprovalStatus` (PENDING, APPROVED, REJECTED, EXPIRED) · `AgentType` (TECHNICAL_SEO, KEYWORD_RESEARCH, CONTENT_SEO, COMPETITOR_ANALYSIS, ECOMMERCE_SEO, GEO, SEO_STRATEGY) · `RecommendationType` (FIX_ISSUE, CREATE_CONTENT, OPTIMIZE_PAGE, TARGET_KEYWORD, UPDATE_SCHEMA, DISAVOW_LINK) · `Priority` (CRITICAL, HIGH, MEDIUM, LOW) · `RecommendationStatus` (PENDING, APPROVED, REJECTED, IN_PROGRESS, COMPLETED, DEFERRED) · `ActionType` (CMS_UPDATE, CONTENT_CREATE, SCHEMA_INJECT, LINK_DISAVOW, WORKFLOW_TRIGGER) · `ActionStatus` (PENDING, EXECUTING, COMPLETED, FAILED, ROLLED_BACK)

### 3.4 Prisma Client Extension — Multi-Tenancy & Soft Delete

Implemented in Phase 1 as a Prisma `$extends` query component in `packages/prisma/src/` (the draft's `$use` sketch is superseded; semantics unchanged — [ADR-002](docs/adr/002-multi-tenancy-strategy.md), [ADR-007](docs/adr/007-prisma-extension-rbac.md)):

- `findMany` / `findFirst` / `findUnique`: inject `organizationId` + `deletedAt: null` for every scoped model.
- `create` / `upsert`: stamp `organizationId` from request/job context (never trusted from the client payload).
- `update` / `updateMany`: scope by `organizationId`.
- `delete` / `deleteMany`: rewritten to `update { deletedAt }` (soft delete).
- `AuditLog` rows are written by the same extension/interceptor pair with before/after diffs.

---

## 4. API CONTRACTS (MAIN ENDPOINTS)

### 4.1 Design Standards

- **Versioning**: `/api/v1` prefix, header `Accept: application/vnd.seo.v1+json` ([ADR-008](docs/adr/008-api-versioning-contracts.md))
- **Authentication**: Bearer JWT access token + refresh-token rotation; OAuth providers Google/GitHub/Microsoft
- **Multi-Tenancy**: `X-Organization-ID` header, validated against the caller's memberships by `OrganizationGuard` before any controller runs
- **Authorization**: RBAC guard (`@RequirePermissions('project:create')`, …) against `Role`/`Permission` ([ADR-007](docs/adr/007-prisma-extension-rbac.md))
- **Rate Limiting**: Tier-based (Free: 100/min, Starter: 500/min, Professional: 2000/min, Agency: 5000/min)
- **Pagination**: Cursor-based (`cursor`, `limit`, `direction`) for all lists; offset only for exports
- **Errors**: RFC 7807 Problem Details (`type`, `title`, `status`, `detail`, `instance`, `extensions`) via the global exception filter
- **Idempotency**: `Idempotency-Key` header on all mutating endpoints; BullMQ jobs carry the same key
- **Validation**: Shared Zod schemas (`packages/validators`) → DTO pipe; identical schemas validate MCP tool I/O
- **Webhooks**: `X-Webhook-Signature` (HMAC-SHA256), retry with exponential backoff
- **Async contract**: long operations return `202 Accepted` + `executionId`/`sessionId`; clients poll or subscribe (WebSocket) — never block the HTTP request

### 4.2 Core Endpoints

#### Authentication & Organization

```
POST   /api/v1/auth/register           # Register user + create organization
POST   /api/v1/auth/login              # Email/password login
POST   /api/v1/auth/oauth/:provider    # Initiate OAuth (Google, GitHub, Microsoft)
GET    /api/v1/auth/oauth/:provider/callback
POST   /api/v1/auth/refresh            # Refresh access token
POST   /api/v1/auth/logout             # Revoke refresh token
POST   /api/v1/auth/forgot-password    # Request reset email
POST   /api/v1/auth/reset-password     # Reset with token
GET    /api/v1/auth/me                 # Current user + memberships
PATCH  /api/v1/auth/me                 # Update profile

GET    /api/v1/organizations           # List user's organizations
POST   /api/v1/organizations           # Create organization (owner)
GET    /api/v1/organizations/:id       # Get organization details
PATCH  /api/v1/organizations/:id       # Update organization
DELETE /api/v1/organizations/:id       # Delete (soft)
GET    /api/v1/organizations/:id/members
POST   /api/v1/organizations/:id/members     # Invite member
PATCH  /api/v1/organizations/:id/members/:userId  # Update role
DELETE /api/v1/organizations/:id/members/:userId  # Remove member
GET    /api/v1/organizations/:id/roles
GET    /api/v1/organizations/:id/permissions
GET    /api/v1/organizations/:id/usage        # Quota usage
GET    /api/v1/organizations/:id/billing      # Subscription, invoices
```

#### Projects & Websites

```
GET    /api/v1/projects                    # List (cursor pagination)
POST   /api/v1/projects                    # Create
GET    /api/v1/projects/:id                # Get with websites summary
PATCH  /api/v1/projects/:id                # Update
DELETE /api/v1/projects/:id                # Soft delete
GET    /api/v1/projects/:id/audit-summary  # Latest audit scores

GET    /api/v1/projects/:projectId/websites
POST   /api/v1/projects/:projectId/websites
GET    /api/v1/websites/:id
PATCH  /api/v1/websites/:id
DELETE /api/v1/websites/:id
GET    /api/v1/websites/:id/pages          # Paginated, filterable
GET    /api/v1/websites/:id/pages/:pageId
GET    /api/v1/websites/:id/crawl-tree     # Hierarchical URL tree
```

#### Crawling & Audit

```
POST   /api/v1/websites/:id/crawl          # Start crawl session (202 + sessionId)
GET    /api/v1/crawl-sessions              # List (filter by website, status)
GET    /api/v1/crawl-sessions/:id          # Get with progress
PATCH  /api/v1/crawl-sessions/:id/pause
PATCH  /api/v1/crawl-sessions/:id/resume
POST   /api/v1/crawl-sessions/:id/cancel
GET    /api/v1/crawl-sessions/:id/results  # Paginated crawl results
GET    /api/v1/crawl-sessions/:id/issues   # Paginated issues
GET    /api/v1/crawl-sessions/:id/audit    # SeoAudit with breakdown
GET    /api/v1/websites/:id/issues         # Aggregated issues across sessions
GET    /api/v1/issues/:id                  # Single issue: description + technicalProof + solution
PATCH  /api/v1/issues/:id                  # Update status, assignee
```

**Implemented Phase 2/3 routes (actual paths):**

```
# Crawling orchestration (CrawlingModule, Phase 3) + visualizer reads (Phase 2)
POST   /api/v1/websites/:id/crawl
PATCH  /api/v1/crawl-sessions/:sessionId/pause
PATCH  /api/v1/crawl-sessions/:sessionId/resume
POST   /api/v1/crawl-sessions/:sessionId/cancel
GET    /api/v1/websites/:id/crawl/graph?maxDepth=&sessionId=
GET    /api/v1/websites/:id/crawl-tree
GET    /api/v1/websites/:id/crawl/sessions
GET    /api/v1/crawl-sessions/:sessionId/results?statusCode=
GET    /api/v1/crawl-sessions/:sessionId/issues

# Indexability Analyzer (Phase 2)
GET    /api/v1/websites/:id/indexability?crawlSessionId=
POST   /api/v1/websites/:id/indexability/analyze
GET    /api/v1/websites/:id/indexability/issues

# Technical SEO audit + CWV + issue workflow (Phase 3)
POST   /api/v1/websites/:id/audit/run
GET    /api/v1/websites/:id/audit/latest
GET    /api/v1/websites/:id/audits
GET    /api/v1/websites/:id/performance?url=
GET    /api/v1/websites/:id/seo-issues?severity=&status=
GET    /api/v1/seo-issues/:issueId
PATCH  /api/v1/seo-issues/:issueId

# Structured Data (Phase 3)
GET    /api/v1/websites/:id/structured-data
POST   /api/v1/websites/:id/structured-data/analyze

# Keyword Research additions (Phase 2)
POST   /api/v1/projects/:projectId/keywords/classify
POST   /api/v1/projects/:projectId/keywords/bulk
GET    /api/v1/keywords/:id/rankings
POST   /api/v1/keywords/:id/targets
GET    /api/v1/keywords/:id/targets
DELETE /api/v1/keywords/:id/targets/:targetId
DELETE /api/v1/keyword-groups/:id/keywords/:keywordId
GET    /api/v1/projects/:projectId/pages
```

**Implemented Phase 5 routes (actual paths):**

```
# AEO Analyzer (AeoModule)
GET    /api/v1/websites/:id/aeo
POST   /api/v1/websites/:id/aeo/audit

# GEO / AI Search (AiSearchModule + worker ai-visibility processor)
GET    /api/v1/projects/:projectId/ai-search/providers
POST   /api/v1/projects/:projectId/ai-search/providers/:providerId/connect
DELETE /api/v1/projects/:projectId/ai-search/providers/:providerId
GET    /api/v1/projects/:projectId/ai-prompts
POST   /api/v1/projects/:projectId/ai-prompts
PATCH  /api/v1/ai-prompts/:id
DELETE /api/v1/ai-prompts/:id
POST   /api/v1/projects/:projectId/ai-visibility/check
GET    /api/v1/projects/:projectId/ai-visibility
GET    /api/v1/projects/:projectId/ai-visibility/trends?engine=&days=

# Entity SEO (EntitiesModule)
GET    /api/v1/projects/:projectId/entities
POST   /api/v1/projects/:projectId/entities
GET    /api/v1/projects/:projectId/entities/graph
GET    /api/v1/projects/:projectId/entities/consistency
POST   /api/v1/websites/:id/entities/extract
GET    /api/v1/entities/:id
PATCH  /api/v1/entities/:id
DELETE /api/v1/entities/:id
POST   /api/v1/entities/:id/relationships
DELETE /api/v1/entity-relationships/:id
GET    /api/v1/entities/:id/mentions
POST   /api/v1/entities/:id/mentions
```

**Implemented Phase 6 routes (actual paths):**

```
# Google integrations (IntegrationsModule google connect/callback — OAuth wiring)
GET    /api/v1/integrations/google/authorize-url?type=GSC|GA4
POST   /api/v1/integrations/google/connect
POST   /api/v1/integrations/google/callback
POST   /api/v1/integrations/:id/sync            # GSC/GA4 branch enqueues sync:gsc / sync:ga4

# Analytics read models (AnalyticsModule)
GET    /api/v1/websites/:id/analytics/search-performance?from=&to=
GET    /api/v1/websites/:id/analytics/queries?from=&to=&search=
GET    /api/v1/websites/:id/analytics/pages?from=&to=
GET    /api/v1/websites/:id/analytics/comparison?from=&to=&previousFrom=&previousTo=
GET    /api/v1/websites/:id/analytics/ga4?from=&to=
POST   /api/v1/websites/:id/analytics/anomalies/detect
GET    /api/v1/websites/:id/analytics/anomalies
GET    /api/v1/notifications
PATCH  /api/v1/notifications/:id/read

# Reports (ReportsModule — API-hosted processor + MinIO)
POST   /api/v1/websites/:id/reports/generate
GET    /api/v1/websites/:id/reports
GET    /api/v1/reports/:reportId/download
POST   /api/v1/projects/:projectId/report-schedules
GET    /api/v1/projects/:projectId/report-schedules
PATCH  /api/v1/report-schedules/:id
DELETE /api/v1/report-schedules/:id
```

**Implemented Phase 7 routes (actual paths):**

```
# LLM routing (AiModule, encrypted credentials)
GET    /api/v1/llm/providers
POST   /api/v1/llm/providers/:providerId/connect
DELETE /api/v1/llm/providers/:providerId
POST   /api/v1/llm/ping

# MCP explorer (McpController)
GET    /api/v1/mcp/tools
POST   /api/v1/mcp/tools/:toolName/call

# Agents (AgentsModule)
GET    /api/v1/projects/:projectId/agents
POST   /api/v1/projects/:projectId/agents/:agentRef/execute
GET    /api/v1/agent-executions/:id
GET    /api/v1/projects/:projectId/agent-executions

# Workflows + HITL (WorkflowsModule)
GET    /api/v1/workflows?projectId=
POST   /api/v1/workflows
GET    /api/v1/workflows/:id
PATCH  /api/v1/workflows/:id
DELETE /api/v1/workflows/:id
POST   /api/v1/workflows/:id/execute
GET    /api/v1/workflow-executions?projectId=
GET    /api/v1/workflow-executions/:id
POST   /api/v1/workflow-executions/:id/rollback
GET    /api/v1/workflow-approvals?status=
GET    /api/v1/workflow-approvals/:id
POST   /api/v1/workflow-approvals/:id/approve
POST   /api/v1/workflow-approvals/:id/reject
```

**Implemented Phase 8 routes (actual paths):**

```
# Executive dashboard (DashboardModule)
GET    /api/v1/dashboard/executive

# Recommendation Center (RecommendationsModule)
GET    /api/v1/recommendations?status=&priority=&type=&projectId=&websiteId=&assigneeId=&search=&unassigned=
GET    /api/v1/recommendations/:id
POST   /api/v1/recommendations/:id/accept
POST   /api/v1/recommendations/:id/reject
POST   /api/v1/recommendations/:id/defer
POST   /api/v1/recommendations/:id/assign
POST   /api/v1/recommendations/:id/complete
POST   /api/v1/recommendations/:id/verify

# Notifications (NotificationsModule — supersedes Phase 6 analytics-hosted routes)
GET    /api/v1/notifications?type=&unreadOnly=
GET    /api/v1/notifications/unread-count
GET    /api/v1/notifications/channels
PATCH  /api/v1/notifications/read-all
PATCH  /api/v1/notifications/:id/read

# Billing & quotas (BillingModule; QuotaGuard global, 402 on @RequireQuota endpoints)
GET    /api/v1/billing/plans
GET    /api/v1/billing/usage
GET    /api/v1/billing/subscription
POST   /api/v1/billing/checkout
POST   /api/v1/billing/portal
POST   /api/v1/billing/plan        # sandbox switch (409 when Stripe configured)
POST   /api/v1/billing/webhook     # Stripe HMAC skeleton (503 when secret unset)

# Profile (AuthController)
PATCH   /api/v1/auth/me
```

**Implemented Phase 9 routes (actual paths):**
No new HTTP routes are introduced in Phase 9 (stabilization & production hardening phase). All Phase 8 routes remain active; Phase 9 adds E2E coverage (Playwright), resilience/security unit tests, and production hardening (Docker profiles, security headers, `scripts/verify-prod.sh`).

#### Keywords & Content

```
GET    /api/v1/projects/:projectId/keywords
POST   /api/v1/projects/:projectId/keywords
GET    /api/v1/keywords/:id
PATCH  /api/v1/keywords/:id
DELETE /api/v1/keywords/:id
POST   /api/v1/keywords/bulk               # Bulk import
GET    /api/v1/projects/:projectId/keyword-groups
POST   /api/v1/projects/:projectId/keyword-groups
GET    /api/v1/keyword-groups/:id
PATCH  /api/v1/keyword-groups/:id
DELETE /api/v1/keyword-groups/:id
POST   /api/v1/keyword-groups/:id/keywords # Add keywords to group

GET    /api/v1/keywords/:id/rankings       # Historical rankings
GET    /api/v1/projects/:projectId/rankings/summary  # Aggregate positions
GET    /api/v1/projects/:projectId/content-gaps       # Keyword gaps vs competitors
```

#### Competitors & Backlinks

```
GET    /api/v1/projects/:projectId/competitors
POST   /api/v1/projects/:projectId/competitors
GET    /api/v1/competitors/:id
PATCH  /api/v1/competitors/:id
DELETE /api/v1/competitors/:id
POST   /api/v1/competitors/:id/crawl       # Trigger competitor crawl
GET    /api/v1/competitors/:id/backlinks
GET    /api/v1/competitors/:id/keyword-gaps
GET    /api/v1/projects/:projectId/backlinks
```

#### Analytics (GSC/GA4), Reports & AI Visibility (GEO)

```
GET    /api/v1/integrations                # List connections (explicit disconnected state when unconfigured)
POST   /api/v1/integrations                # Create (OAuth initiate)
GET    /api/v1/integrations/:id
DELETE /api/v1/integrations/:id
POST   /api/v1/integrations/:id/sync       # Trigger manual sync (202)
GET    /api/v1/integrations/:id/sync-status

GET    /api/v1/projects/:projectId/search-performance  # Aggregated metrics
GET    /api/v1/projects/:projectId/search-queries      # Top queries
GET    /api/v1/projects/:projectId/search-pages        # Top pages
GET    /api/v1/projects/:projectId/anomalies           # Detected anomalies (explainable rules)
GET    /api/v1/projects/:projectId/reports             # Generated reports
POST   /api/v1/projects/:projectId/reports             # Generate report (Dashboard/PDF/CSV/XLSX)
GET    /api/v1/reports/:id/download        # Presigned URL (MinIO)

GET    /api/v1/projects/:projectId/ai-visibility
POST   /api/v1/projects/:projectId/ai-visibility/check  # Run check (202 + checkId)
GET    /api/v1/projects/:projectId/ai-visibility/history
GET    /api/v1/projects/:projectId/ai-visibility/trends
```

#### AI Agents & MCP

```
GET    /api/v1/agents                        # List (system + custom)
POST   /api/v1/agents                        # Create custom agent
GET    /api/v1/agents/:id
PATCH  /api/v1/agents/:id
DELETE /api/v1/agents/:id
POST   /api/v1/agents/:id/execute            # Run agent (202 + executionId)
GET    /api/v1/agent-executions/:id          # Get execution result (output, tokensUsed, costUsd)
GET    /api/v1/projects/:projectId/agent-executions

GET    /api/v1/mcp/tools                     # List available MCP tools (Zod schemas)
POST   /api/v1/mcp/tools/:name/execute       # Execute tool (external MCP clients, API key + org scope)
# Tool families: crawl, gsc, ga4, keywords, competitors, backlinks, shopify, wordpress, analytics, reports
```

#### Workflows & Human-in-the-Loop

```
GET    /api/v1/workflows
POST   /api/v1/workflows
GET    /api/v1/workflows/:id
PATCH  /api/v1/workflows/:id
DELETE /api/v1/workflows/:id
POST   /api/v1/workflows/:id/execute         # Start execution (202 + executionId)
GET    /api/v1/workflow-executions/:id
GET    /api/v1/workflow-executions/:id/steps
POST   /api/v1/workflow-approvals/:id/approve   # Resume execution after HITL gate
POST   /api/v1/workflow-approvals/:id/reject    # Abort / rollback path
GET    /api/v1/workflow-approvals/pending       # Current user's pending approvals
```

#### Recommendations & Billing

```
GET    /api/v1/recommendations               # Recommendation Center (filterable: priority, impact, effort, status)
GET    /api/v1/recommendations/:id           # Detail: rationale, impactScore, effortScore, linked issue/keyword/page
PATCH  /api/v1/recommendations/:id           # Update status, assignee
POST   /api/v1/recommendations/:id/approve   # Approve → trigger workflow (HITL still applies to CMS writes)
POST   /api/v1/recommendations/:id/reject
GET    /api/v1/recommendations/:id/actions

GET    /api/v1/billing/plans                 # Free / Starter / Professional / Agency
GET    /api/v1/billing/subscription
POST   /api/v1/billing/checkout              # Create Stripe Checkout session
POST   /api/v1/billing/portal                # Create Stripe Billing Portal session
GET    /api/v1/billing/usage                 # Current-period usage (sites, crawled pages, AI queries)
GET    /api/v1/billing/quotas                # Quota limits and remaining
```

### 4.3 BullMQ Queues & Jobs

| Queue | Jobs | Producer | Consumer | Idempotency / retry |
|---|---|---|---|---|
| `crawl` | `crawl:session` | `CrawlingModule` (API producer) | `apps/worker` crawler processor (**implemented**) | `jobId = crawl-<sessionId>`; attempts 3, exponential backoff, DLQ; pause/resume/cancel via persisted session status polling |
| `audit` | `audit:run`, `audit:page` | API on-demand (`TechnicalSeoModule.runAudit`) | `apps/worker` foundation processor (audit executes in API today) | `jobId = crawlSessionId:pageId:ruleVersion` |
| `sync` | `sync:shopify`, `sync:wordpress` (Phase 4), `sync:gsc`, `sync:ga4` (**implemented** Phase 6) | API `POST /integrations/:id/sync` | `apps/worker` CMS + Google sync processors | `jobId = sync-<integrationId>-<ts>`; 429 retry with Retry-After; idempotent natural-key upserts; integration status/lastSyncAt/lastError per outcome |
| `agent` | `agent:execute` | API (AgentsModule) / workflow engine AGENT nodes | `apps/worker` `AgentService` (**implemented** Phase 7) | `jobId = agent-<executionId>`; grounding + ≤6 structured LLM turns; steps/tokens/cost persisted on `AgentExecution` |
| `workflow` | `workflow:execute`, `workflow:resume`, `workflow:rollback` | API (WorkflowsModule) / HITL decisions | `apps/worker` `WorkflowService` (**implemented** Phase 7) | Context persisted per node (crash-safe pause/resume); APPROVAL pauses in `WAITING_APPROVAL`; CMS apply only after APPROVED |
| `report` | `report:generate` | API on-demand (`ReportsModule`) + repeatable schedules | API-hosted processor (`ReportsQueueService` Worker) | `jobId = report-<reportId>`; scheduled via `upsertJobScheduler` cron (DAILY/WEEKLY/MONTHLY); files to MinIO with presigned downloads |
| `ai-visibility` | `ai-visibility:check` | API `POST /projects/:id/ai-visibility/check` (on-demand; schedulable) | `apps/worker` AI visibility processor (**implemented** Phase 5) | `jobId = ai-<promptId>-<provider>-<ts>`; attempts 3/backoff; brand/competitor mention + sentiment extraction; daily `AiVisibilityResult` recompute (score = mentionRate·65 + min(35, avgCitations·7)) |

### 4.4 Webhook Events (outbound & internal signals)

| Event | Payload Key Fields |
|-------|-------------------|
| `crawl.session.completed` | `sessionId`, `websiteId`, `stats` |
| `crawl.session.failed` | `sessionId`, `error` |
| `audit.completed` | `auditId`, `websiteId`, `score`, `issueCounts` |
| `sync.gsc.completed` | `integrationId`, `dateRange`, `rowsSynced` |
| `sync.ga4.completed` | `integrationId`, `dateRange`, `rowsSynced` |
| `anomaly.detected` | `type`, `severity`, `details` (rule, window, observed vs expected) |
| `workflow.execution.completed` | `executionId`, `workflowId`, `output` |
| `workflow.approval.required` | `approvalId`, `title`, `beforeState`, `afterState`, `expiresAt` |
| `agent.execution.completed` | `executionId`, `agentId`, `output`, `costUsd` |
| `recommendation.created` | `recommendationId`, `type`, `priority`, `impactScore` |
| `report.generated` | `reportId`, `format`, `downloadUrl` |
| `quota.exceeded` | `quotaType`, `limit`, `current`, `organizationId` |

---

## 5. MONOREPO STRUCTURE

```text
seo-intelligence-platform/
├── docker-compose.yml                  # PostgreSQL 16, Redis 8, MinIO Chainguard (+ profiles app/edge)
├── package.json                        # pnpm 12.29.0 workspaces, Turbo 2.11
├── pnpm-workspace.yaml                 # apps/* + packages/*, allowBuilds
├── pnpm-lock.yaml
├── turbo.json                          # build/test/typecheck pipelines (test: uncached, concurrency 4)
├── tsconfig.base.json
├── .env.example
├── .gitignore
├── README.md
├── ARCHITECTURE.md                     # This file (synced post Phase 3)
├── SPEC.md                             # Product specification (source)
├── .github/
│   └── workflows/
│       └── ci.yml                      # install → prisma generate/migrate → build → seed → test → typecheck
├── docker/
│   ├── Dockerfile.migrate              # migrate deploy + seed job
│   ├── postgres/init.sql               # pgcrypto + citext
│   ├── redis/redis.conf                # BullMQ-oriented config
│   └── nginx/
│       ├── nginx.conf
│       └── conf.d/default.conf         # edge reverse proxy (profile: edge)
├── docs/
│   ├── adr/                            # ADR-001 … ADR-009
│   ├── api/                            # OpenAPI documents (generated by scripts/generate-types.sh)
│   └── architecture/
│       ├── c4-context.mmd
│       ├── c4-container.mmd
│       ├── c4-component.mmd
│       └── c4-deployment.mmd
├── packages/
│   ├── config/                         # Shared TS bases (typescript/{base,nestjs,nextjs}.json)
│   ├── types/                          # @seo/types — permissions, roles, queue names, API types
│   │   └── src/index.ts
│   ├── validators/                     # @seo/validators — Zod 4 schemas (DTO + MCP)
│   │   ├── src/index.ts
│   │   └── test/validators.spec.ts
│   ├── crypto/                         # @seo/crypto — AES-256-GCM, scrypt passwords, HS256 JWT
│   │   ├── src/index.ts
│   │   └── test/crypto.spec.ts
│   ├── llm/                            # @seo/llm — provider abstraction + prompt sanitizer
│   │   ├── src/{index,types,factory,prompt-sanitizer}.ts
│   │   ├── src/providers/{base,openai,anthropic}.ts
│   │   └── test/llm.spec.ts
│   ├── cms-adapters/                   # @seo/cms-adapters — Shopify + WordPress adapters (Phase 4)
│   │   ├── src/{index,types,shopify.adapter,wordpress.adapter}.ts
│   │   └── test/adapters.spec.ts       # mocked-fetch adapter tests (pagination, 429, payloads)
│   ├── mcp/                            # @seo/mcp — 5 internal MCP servers (20 tools) + 7-agent catalog (Phase 7)
│   │   ├── src/{index,types,server,registry,agent-catalog}.ts
│   │   ├── src/tools/{crawler,gsc,keyword,cms,analytics,_db}.ts
│   │   └── test/mcp.spec.ts            # RBAC/Zod fail-closed, JSON-RPC, audit tests
│   ├── google-adapters/                # @seo/google-adapters — GSC/GA4 clients + Google OAuth (Phase 6)
│   │   ├── src/{index,types,oauth,gsc.adapter,ga4.adapter}.ts
│   │   └── test/adapters.spec.ts       # mocked Google APIs (pagination, 429, OAuth refresh)
│   ├── ai-search/                      # @seo/ai-search — grounded AI search providers (Phase 5)
│   │   ├── src/{index,types,registry}.ts
│   │   ├── src/{perplexity,gemini,openrouter,openai-search}.adapter.ts
│   │   └── test/adapters.spec.ts       # mocked provider responses, citation parsing, 429s
│   ├── ui/                             # @seo/ui — shared React primitives (shadcn-style)
│   │   └── src/{index.ts,button.tsx}
│   └── prisma/                         # @seo/prisma — schema, migrations, $extends tenant client, seed
│       ├── prisma/
│       │   ├── schema.prisma
│       │   └── migrations/
│       │       ├── 20261211184409_init/
│       │       ├── 20261213033927_phase2_module1/
│       │       ├── 20261214224801_phase4_module3/
│       │       ├── 20261215074532_phase5_aeo_geo_entity/
│       │       ├── 20261215074802_phase5_openrouter_engine/
│       │       ├── 20261215100814_phase6_data_engineering/
│       │       └── 20261215110000_phase7_llm_providers/
│       ├── src/{client,tenant-context,index,seed}.ts
│       └── test/tenant-isolation.spec.ts
├── apps/
│   ├── api/                            # @seo/api — NestJS 12 (ESM, Express 5), TypeScript ^6.0.3
│   │   ├── Dockerfile
│   │   ├── nest-cli.json
│   │   ├── vitest.config.ts
│   │   ├── src/
│   │   │   ├── main.ts                 # bootstrap: /api/v1, CORS, correlation-id, Swagger /api/docs
│   │   │   ├── app.module.ts           # global guards/pipe/filter/interceptor wiring
│   │   │   ├── auth/                   # register/login/refresh/logout/me + TokenService sessions
│   │   │   ├── users/                  # profiles + memberships
│   │   │   ├── organizations/          # orgs, members, roles, permissions, usage
│   │   │   ├── projects/               # project CRUD + audit summary (+ nested websites)
│   │   │   ├── websites/               # website CRUD + discovered pages + crawl tree
│   │   │   ├── crawl/                  # visualizer reads: graph, sessions, results, issues
│   │   │   ├── crawling/               # orchestration: enqueue + pause/resume/cancel (BullMQ)
│   │   │   ├── indexability/           # pure rules (indexability.rules.ts) + persisted SeoIssue
│   │   │   ├── keywords/               # KeywordResearchModule + intent-classifier.ts
│   │   │   ├── technical-seo/          # audit-rules.ts (25 rules), pagespeed.service.ts (CWV), service/controller
│   │   │   ├── structured-data/        # schema-validator.ts (14 types) + service/controller
│   │   │   ├── integrations/           # encrypted credentials, connect/status/sync, approval-gated changes
│   │   │   ├── ecommerce/              # classifier-driven audits + product optimizer (ecommerce.rules.ts)
│   │   │   ├── saas/                   # intent→conversion matrix, gaps, cannibalization (saas-rules.ts)
│   │   │   ├── content/                # clusters, topic authority, briefs, calendar, link suggestions
│   │   │   ├── competitors/            # CRUD, shadow-website crawls, measured compare
│   │   │   ├── backlinks/              # import (dedupe), overview analytics, lost detection
│   │   │   ├── aeo/                    # answer-readiness heuristics (aeo-rules.ts) + audit persistence
│   │   │   ├── ai-search/              # providers (encrypted), prompts, checks enqueue, dashboard/trends
│   │   │   ├── entities/               # registry CRUD, extraction, graph, consistency, mentions
│   │   │   ├── analytics/              # GSC/GA4 read models, comparison, anomaly-rules.ts, notifications
│   │   │   ├── reports/                # exporters (PDF/CSV/XLSX), MinIO storage, schedules, API-hosted processor
│   │   │   ├── ai/                     # LLM router (encrypted providers, ping) + MCP explorer controller
│   │   │   ├── agents/                 # 7-agent catalog seeding, trigger, execution trace
│   │   │   ├── workflows/              # DAG templates/CRUD/execute, HITL approvals, workflow-graph.ts (pure DAG helpers)
│   │   │   ├── billing/                # plans/limits, usage service, QuotaGuard (402), Stripe adapter (sandbox-aware)
│   │   │   ├── notifications/          # feed/filters/unread/mark-all, email-adapter.ts (noop/webhook), emit()
│   │   │   ├── recommendations/        # org-wide inbox, accept/reject/defer/assign/complete/verify + AuditLog
│   │   │   └── dashboard/              # executive aggregation with explicit disconnected/demo sources
│   │   │   ├── health/                 # GET /api/v1/health (public)
│   │   │   ├── config/                 # ConfigModule (global) + env validation
│   │   │   ├── prisma/                 # PrismaService (base + tenant clients)
│   │   │   └── common/                 # decorators, filters, guards, interceptors, logger, pipes, types, utils
│   │   └── test/
│   │       ├── unit/                   # guards, foundation, intent-classifier, indexability-rules, audit-rules, schema-validator
│   │       └── integration/            # api.spec.ts (Phase 1), phase2.spec.ts, phase3.spec.ts, phase4.spec.ts
│   ├── web/                            # @seo/web — Next.js 16.5 App Router, React 19.3, Tailwind, Recharts
│   │   ├── Dockerfile
│   │   ├── next.config.js              # transpilePackages: @seo/ui, @seo/validators, @seo/types
│   │   ├── tailwind.config.ts
│   │   ├── postcss.config.js
│   │   └── src/
│   │       ├── app/
│   │       │   ├── layout.tsx          # root layout (suppressHydrationWarning for extension attrs)
│   │       │   ├── page.tsx            # → /dashboard
│   │       │   ├── globals.css         # Tailwind + shadcn/ui design tokens
│   │       │   ├── (auth)/             # login/, register/
│   │       │   └── (dashboard)/
│   │       │       ├── layout.tsx      # auth gate + org switcher + TanStack Query provider + nav
│   │       │       ├── dashboard/      # tenant usage counters
│   │       │       └── projects/
│   │       │           ├── page.tsx    # projects list/create
│   │       │           └── [projectId]/
│   │       │               ├── page.tsx
│   │       │               ├── keywords/               # Keyword Research Manager
│   │       │               ├── content/                # Content Strategy planner (clusters/briefs/calendar)
│   │       │               ├── competitors/            # Competitor definitions + measured compare
│   │       │               ├── backlinks/              # Backlink import/analytics/lost detection
│   │       │               ├── ai-visibility/          # GEO dashboard (providers, prompts, trends, share of voice)
│   │       │               └── entities/               # Entity registry + knowledge graph view
│   │       │               └── websites/[websiteId]/
│   │       │                   ├── crawl/              # Crawl Visualizer (tree + link graph)
│   │       │                   ├── ecommerce/          # E-commerce SEO dashboard + findings
│   │       │                   ├── saas/               # SaaS Intent→Conversion matrix + gaps
│   │       │                   ├── aeo/                # AEO Content Inspector (readiness breakdown + suggestions)
│   │       │                   ├── indexability/       # Indexability Inspector
│   │       │                   ├── technical/          # Technical SEO Dashboard (+ crawl control, CWV)
│   │       │                   │   └── issues/         # SeoIssue inspector + status workflow
│   │       │                   └── structured-data/    # Structured Data inspector
│   │       ├── components/
│   │       │   ├── query-provider.tsx
│   │   │   ├── org-switcher.tsx
│   │   │   └── ui/{button,badge,input}.tsx
│   │       ├── reports/                  # Reports Center (builder, schedules, downloads)
│   │       ├── ai-automation/            # AI & Automation (Phase 7)
│   │       │   ├── agents/               # agent catalog, model routing, trigger, trace viewer
│   │       │   ├── mcp-tools/            # MCP schema inspector + permission matrix
│   │       │   └── workflows/            # workflow runner/builder + HITL approval queue (diffs)
│   │       ├── recommendations/        # Recommendation Center inbox + workflow actions
│   │       ├── notifications/          # notification feed, filters, mark-all-read
│   │       └── settings/               # profile / organization / members / permissions / api-credentials / billing
│   │       └── integrations/             # CMS setup, catalog, optimizer, approval modal + history
│   │       └── lib/{api,utils}.ts      # typed API client (JWT + X-Organization-ID), cn()
│   └── worker/                         # @seo/worker — BullMQ 6 ESM, single application for all queues
│       ├── Dockerfile                  # + Chromium for optional Playwright rendering
│       ├── src/
│       │   ├── main.ts                 # bootstrap, dedicated Redis connections, graceful shutdown
│       │   ├── queues.ts               # Queue/Worker factories; crawl:session → CrawlerService
│       │   ├── job.ts                  # base job envelope (organizationId + idempotencyKey)
│       │   ├── health.ts               # HTTP GET /health (:4100) with Redis ping
│       │   └── crawler/
│       │       ├── crawler.service.ts          # BFS orchestration, dedupe, pause/resume/cancel polling
│       │       ├── ssrf-protection.service.ts  # DNS/IP validation, redirect-hop gating (ADR-006)
│       │       ├── robots-txt.service.ts       # RFC 9309 parser + allowance rules
│       │       ├── sitemap.service.ts          # XML sitemap/index discovery
│       │       ├── fetcher.service.ts          # SSRF-safe fetch (manual redirects, renderer hook)
│       │       ├── playwright.service.ts       # optional Chromium rendering (playwright-core)
│       │       └── html-parser.service.ts      # Cheerio meta/links/headings + JSON-LD/Microdata/RDFa
│       ├── sync/
│       │   ├── cms-sync.service.ts     # Shopify/WP import → CatalogItem + WebsitePage (Phase 4)
│       │   ├── google-sync.service.ts  # GSC/GA4 incremental sync, token refresh, idempotent upserts (Phase 6)
│       │   └── ../agent + ../workflow/ # AgentService + WorkflowService (Module 6, see worker tree below)
│       ├── ai-visibility/
│       │   └── ai-visibility.service.ts  # grounded checks: mentions/citations/sentiment/daily aggregates
│       └── test/
│           ├── worker.spec.ts            # foundation queue + Redis round-trip (isolated queue)
│           ├── crawler.spec.ts           # SSRF/robots/sitemap/parser/fetcher unit tests
│           ├── crawler-integration.spec.ts  # full session vs fake fetcher, real DB persistence
│           ├── cms-sync-integration.spec.ts  # fake WP server + real DB sync (encrypted seed)
│           ├── ai-visibility-integration.spec.ts  # fake provider + real DB GEO processor test
│           └── google-sync-integration.spec.ts  # fake Google APIs + real DB sync idempotency test
│           └── agent-workflow-integration.spec.ts  # fake LLM + real DB: agent loop, HITL pause/approve/reject/rollback
│           └── phase8-notifications.spec.ts  # worker triggers: sync-failure broadcast + HITL approval pending
└── scripts/
    ├── setup.sh                        # first-time setup (env, infra, migrate, seed)
    └── generate-types.sh               # prisma generate + fetch OpenAPI from running API
```

---

## 6. ARCHITECTURE DECISION RECORDS (ADR)

Canonical files in [`docs/adr/`](docs/adr/). Summary:

| ADR | Decision | Status |
|-----|----------|--------|
| [ADR-001](docs/adr/001-monorepo-structure.md) | Monorepo with Turborepo + pnpm workspaces; `packages/` shared, `apps/` deployable | Accepted |
| [ADR-002](docs/adr/002-multi-tenancy-strategy.md) | Multi-tenancy via Prisma `$extends` extension + `organizationId` on every tenant model; soft deletes | Accepted |
| [ADR-003](docs/adr/003-async-processing-bullmq.md) | All long-running work on BullMQ/Redis queues with idempotency keys and DLQ | Accepted |
| [ADR-004](docs/adr/004-llm-abstraction-layer.md) | Provider-agnostic `@seo/llm` package; centralized prompt sanitization against injection from crawled content | Accepted |
| [ADR-005](docs/adr/005-human-in-the-loop-workflows.md) | DAG workflow engine with `APPROVAL` gates; before/after previews; rollback | Accepted |
| [ADR-006](docs/adr/006-crawler-ssrf-protection.md) | SSRF protection: DNS resolution, private-range blocking, redirect re-validation, IP pinning, timeouts | Accepted |
| [ADR-007](docs/adr/007-prisma-extension-rbac.md) | Prisma extension (tenancy/soft-delete/audit) + declarative RBAC guards; shared Zod validation incl. MCP I/O | Accepted |
| [ADR-008](docs/adr/008-api-versioning-contracts.md) | `/api/v1` + OpenAPI-generated clients; cursor pagination; RFC 7807 errors; Pino logs with correlation IDs | Accepted |
| [ADR-009](docs/adr/009-encrypted-api-credentials.md) | AES-256-GCM at rest for API credentials (`encryptedData`/`iv`/`authTag`); worker-only decryption | Accepted |

---

## 7. VALIDATION CHECKLIST (Phase 0 exit criteria)

- [x] **C4 Diagrams** (Context, Container, Component, Deployment) represent system boundaries and data flows — §2, `docs/architecture/*.mmd`
- [x] **Prisma Schema** covers every SPEC.md §4 entity with relations, `onDelete` behavior, unique constraints, indexes and enums — §3, `packages/prisma/prisma/schema.prisma`
- [x] **API Contracts** cover every user-facing operation in SPEC.md §5, plus BullMQ queues and webhook events — §4
- [x] **Monorepo Structure** enables independent build/deploy of frontend, backend and each worker — §5
- [x] **ADRs** address every non-negotiable rule in SPEC.md §2 (strict TS, SOLID layering, no fake features, tenant isolation, credential encryption, SSRF, async idempotency) — §6, `docs/adr/`
- [x] **Security**: SSRF protection (ADR-006), credential encryption (ADR-009), RBAC (ADR-007), multi-tenancy isolation (ADR-002)
- [x] **Async**: all long-running operations mapped to BullMQ queues with idempotency (§4.3, ADR-003)
- [x] **AI**: 7 agents defined, MCP tool families specified, HITL workflow gates designed (§1.4, ADR-004, ADR-005)
- [x] **Observability**: structured Pino logging with end-to-end correlation IDs (ADR-008)

---

**Implementation verification (post Phase 9)**: `pnpm build` 14/14 · `pnpm typecheck` 24/24 · `pnpm turbo run test --concurrency=2` 24/24 tasks (**277 tests passed**: API 173, worker 43, llm 17, mcp 11, google-adapters 7, ai-search 6, cms-adapters 8, prisma 5, validators 9, crypto 9, types 3) · Playwright E2E journey 1/1 passed (register → ECOMMERCE/LOCAL project + website → crawl completion → technical audit → Recommendation Center approval + audit log → HITL workflow approval gate). **Post-Phase 8 hardening:** production compose secrets without defaults (`JWT_SECRET`/`ENCRYPTION_MASTER_KEY` fail-fast; worker also receives the encryption key), refresh tokens persisted as SHA-256 hashes only, global + auth-specific rate limiting (`@nestjs/throttler`: login/register 5/min, refresh 20/min, skipped under `NODE_ENV=test`), UUID MCP idempotency keys, Dockerfiles aligned to pnpm 12.29.0, README/`.env.example` corrected, content dead code removed, ecommerce `persist` honored, AEO audit batched (no N+1), Phase 7 enum casts replaced by typed Prisma maps, Prisma client generated at package build time (`packages/prisma` `build` script runs `prisma generate`), security headers on API/Next/Nginx (`x-content-type-options`, `x-frame-options`, `referrer-policy`, no `x-powered-by`), `scripts/verify-prod.sh` smoke-check (health endpoints + security headers). Docker compose `--profile app --profile edge` config valid; image build blocked in this environment by outbound npm-registry access (i/o timeout) — not a code defect.

**Next Step**: **Phase 10 — Deprecation not required.** Phases 0–9 complete and validated. The platform is production-ready (within sandbox/network constraints: Docker image build requires outbound registry access not available here).
