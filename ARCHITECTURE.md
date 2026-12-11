# ARCHITECTURE.md — SEO Intelligence Platform (SaaS Multi-Tenant)

**Phase 0 — Analysis & Architecture** | Status: **Validated** (2026-12-11) | Source spec: `SPEC.md`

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

| Layer | Technology | Version Constraint |
|-------|------------|-------------------|
| Frontend | Next.js (App Router), React, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod, Recharts | Next.js 14+ |
| Backend | NestJS (Fastify), strict TypeScript, Swagger/OpenAPI, RBAC guards, global exception filter, structured logs (Pino) | NestJS 10+ |
| Database | PostgreSQL + Prisma ORM | PostgreSQL 16+, Prisma 5+ |
| Queue / Cache | Redis + BullMQ | Redis 7+, BullMQ 5+ |
| Object Storage | MinIO (S3-compatible) — HTML snapshots, screenshots, generated reports | Latest |
| Auth | NextAuth.js v5 (frontend) / JWT + refresh rotation + OAuth (backend guards) | Latest |
| Validation | Zod (shared schemas in `packages/validators`, reused by DTOs and MCP tools) | Zod 3+ |
| API Docs | OpenAPI 3.1 generated from NestJS ([ADR-008](docs/adr/008-api-versioning-contracts.md)) | 3.1 |
| Testing | Vitest (unit), Playwright (E2E), integration suites for Prisma/Redis/BullMQ/MCP | Latest |
| Infra | Turborepo + pnpm workspaces, Docker & Docker Compose (dev/staging) / Kubernetes (prod), Nginx reverse proxy | — |

### 1.4 Module Map (SPEC.md §5 → codebase)

| SPEC module | Backend module | Worker | Frontend area |
|---|---|---|---|
| 1 SEO Fundamentals (UX) | `projects`, `seo` | `worker-crawler`, `worker-audit` | Crawl Visualizer, Indexability Analyzer, Keyword Manager |
| 2 Technical SEO & Crawler | `crawl`, `seo` | `worker-crawler` (robots.txt, sitemap, SSRF, Playwright), `worker-audit` (rules, Schema.org, CWV) | Technical Audit dashboard, Structured Data |
| 3 E-commerce & SaaS SEO | `seo`, `integrations` | `worker-sync` (Shopify/WordPress), `worker-audit` | E-commerce, SaaS mapping, Competitors, Backlinks, Content |
| 4 AEO / GEO / Entity SEO | `analytics`, `seo` | `worker-sync`, `worker-agent` (GEO agent) | AI Visibility, Content (AEO/GEO scores), entities graph |
| 5 SEO Data Engineering | `analytics`, `integrations` | `worker-sync` (GSC/GA4 incremental), `worker-audit` (reports) | Analytics (GSC, Traffic, Conversions, Reports), anomaly alerts |
| 6 AI Automation & MCP | `ai` (agents registry, MCP server, workflow engine, LLM abstraction) | `worker-agent` (7 agents), `worker-workflow` (HITL) | AI & Automation (Agents, MCP Tools, Workflows, History) |
| 7 SaaS Platform | `auth`, `organizations`, `billing` | — (webhooks via API) | Recommendation Center, Integrations, Settings, Billing |

**The 7 specialized agents** (SPEC.md §5 Module 6): Technical SEO, Keyword Research, Content SEO, Competitor Analysis, E-commerce SEO, GEO, SEO Strategy — modelled by `Agent.type` (`AgentType` enum) and executed by `worker-agent`.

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
    System(workers, "Async Workers", "BullMQ — Crawler, Audit Engine, Data Sync, AI Agents, Workflow Engine")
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
title Container Diagram — SEO Intelligence Platform

Container_Boundary(frontend_b, "Frontend (Next.js App Router)") {
    Container(web_app, "Web App", "Next.js 14+, React 18, TypeScript", "Server Components, Client Components, TanStack Query, Tailwind, shadcn/ui")
    Container(api_client, "API Client", "TypeScript, Zod", "Generated from OpenAPI, typed hooks")
    Container(auth_client, "Auth Client", "NextAuth.js v5", "Session management, RBAC UI")
}

Container_Boundary(backend_b, "Backend (NestJS)") {
    Container(api_gateway, "API Gateway", "NestJS, Fastify", "REST /api/v1, Swagger, Global Guards, Exception Filter, Rate Limiting")
    Container(auth_module, "Auth Module", "NestJS, Passport, JWT", "JWT Access/Refresh, OAuth Providers, RBAC Guards")
    Container(tenant_module, "Multi-Tenancy", "Prisma Client Extension", "OrganizationId injection, Row-Level Isolation")
    Container(projects_module, "Projects & Crawl", "NestJS, Prisma", "Project/Website CRUD, Crawl Session Management")
    Container(seo_module, "SEO & Content", "NestJS, Prisma", "Keywords, Competitors, Backlinks, Content Analysis")
    Container(analytics_module, "Analytics & GEO", "NestJS, Prisma", "GSC/GA4 Sync, Anomaly Detection, Reports")
    Container(ai_module, "AI & Automation", "NestJS, Prisma", "Agent Registry, MCP Server, Workflow Engine, HITL")
    Container(billing_module, "Billing & Quotas", "NestJS, Prisma", "Plans, Usage Tracking, Quota Enforcement")
}

Container_Boundary(workers_b, "Async Workers (BullMQ)") {
    Container(crawler_worker, "Crawler Worker", "TypeScript, Playwright, Cheerio", "Respects robots.txt, SSRF Protection, JS Rendering Option")
    Container(audit_worker, "Audit Worker", "TypeScript, Lighthouse CI", "Technical SEO Rules, Schema.org Parsing, CWV")
    Container(sync_worker, "Data Sync Worker", "TypeScript", "GSC Incremental, GA4, Shopify, WP")
    Container(agent_worker, "AI Agent Worker", "TypeScript, LLM Abstraction", "7 Specialized Agents, Prompt Injection Protection")
    Container(workflow_worker, "Workflow Engine", "TypeScript, BullMQ", "DAG Execution, HITL Gates, Rollback Support")
}

ContainerDb(postgres, "PostgreSQL", "PostgreSQL 16+, Prisma ORM", "Multi-tenant Schema, Indexes, Migrations")
ContainerDb(redis, "Redis", "Redis 7+", "BullMQ Queues, Cache, Rate Limiting, Sessions")
ContainerDb(minio, "MinIO/S3", "MinIO (S3 API)", "Crawl Snapshots, Reports (PDF/CSV/XLSX), Exports")

Rel(web_app, api_gateway, "HTTPS/REST", "API Calls")
Rel(web_app, auth_client, "HTTPS", "Auth Flow")
Rel(api_gateway, postgres, "Prisma", "Read/Write")
Rel(api_gateway, redis, "Redis Client", "Cache, Rate Limit, Sessions")
Rel(api_gateway, minio, "S3 SDK", "Presigned URLs, File Uploads")
Rel(auth_module, postgres, "Prisma", "Users, Sessions, Roles")
Rel(tenant_module, postgres, "PrismaExtension", "OrganizationId Enforcement")
Rel(crawler_worker, redis, "BullMQ", "Job Queue: crawl:page, crawl:session")
Rel(crawler_worker, postgres, "Prisma", "WebsitePage, CrawlResult, SeoIssue")
Rel(crawler_worker, minio, "S3 SDK", "HTML Snapshots, Screenshots")
Rel(audit_worker, redis, "BullMQ", "Job Queue: audit:run, audit:page")
Rel(audit_worker, postgres, "Prisma", "SeoAudit, SeoIssue, StructuredDataAnalysis")
Rel(audit_worker, psi, "HTTPS", "Core Web Vitals")
Rel(sync_worker, redis, "BullMQ", "Job Queue: sync:gsc, sync:ga4, sync:shopify, sync:wp")
Rel(sync_worker, postgres, "Prisma", "SearchPerformance, SearchQuery, Backlink")
Rel(sync_worker, gsc, "HTTPS/OAuth", "Search Console API")
Rel(sync_worker, ga4, "HTTPS/OAuth", "Analytics Data API")
Rel(sync_worker, shopify, "HTTPS/OAuth", "Admin API")
Rel(sync_worker, wp, "HTTPS/REST", "WP REST API")
Rel(agent_worker, redis, "BullMQ", "Job Queue: agent:execute")
Rel(agent_worker, postgres, "Prisma", "AgentExecution, Recommendation")
Rel(agent_worker, llm, "HTTPS", "LLM Provider API (OpenRouter/Claude/OpenAI)")
Rel(workflow_worker, redis, "BullMQ", "Job Queue: workflow:execute")
Rel(workflow_worker, postgres, "Prisma", "WorkflowExecution, RecommendationAction")
Rel(workflow_worker, shopify, "HTTPS/OAuth", "Controlled Mutations (Post-Approval)")
Rel(workflow_worker, wp, "HTTPS/REST", "Controlled Mutations (Post-Approval)")
```

### 2.3 Component Diagram — Core Modules (Level 3)

```mermaid
C4Component
title Component Diagram — Backend Core Modules

Container_Boundary(backend, "Backend (NestJS)") {
    Component(projects_ctrl, "ProjectsController", "NestJS Controller", "CRUD Project/Website, Crawl Session Control")
    Component(projects_svc, "ProjectsService", "NestJS Service", "Business Logic, Validation, Orchestration")
    Component(crawl_svc, "CrawlService", "NestJS Service", "Session Lifecycle, Queue Enqueue, Progress Tracking")
    Component(seo_ctrl, "SeoController", "NestJS Controller", "Keywords, Groups, Rankings, Competitors")
    Component(keyword_svc, "KeywordService", "NestJS Service", "Research, Clustering, Intent Classification")
    Component(competitor_svc, "CompetitorService", "NestJS Service", "Structure Analysis, Gap Detection")
    Component(analytics_ctrl, "AnalyticsController", "NestJS Controller", "GSC/GA4 Sync Trigger, Reports, Anomalies")
    Component(gsc_svc, "GSCSyncService", "NestJS Service", "Incremental Sync, Token Management, Rate Limit")
    Component(ga4_svc, "GA4SyncService", "NestJS Service", "Property Sync, Conversion Attribution")
    Component(anomaly_svc, "AnomalyDetectionService", "NestJS Service", "Statistical Rules, Alert Generation")
    Component(report_svc, "ReportService", "NestJS Service", "PDF/CSV/XLSX Generation, Scheduling")
    Component(ai_ctrl, "AIController", "NestJS Controller", "Agent Execution, MCP Tools, Workflow Management")
    Component(agent_registry, "AgentRegistry", "NestJS Service", "7 Agents Registration, Capability Schema")
    Component(llm_abstraction, "LLMAbstractionLayer", "TypeScript Class", "Provider-Agnostic Interface, Prompt Sanitization")
    Component(mcp_server, "MCPServer", "NestJS Service", "Tool Definitions (Zod), Execution Sandbox")
    Component(workflow_engine, "WorkflowEngine", "NestJS Service", "DAG Execution, HITL Gates, State Machine")
    Component(billing_ctrl, "BillingController", "NestJS Controller", "Plans, Usage, Quotas, Webhooks")
    Component(quota_svc, "QuotaService", "NestJS Service", "Real-time Enforcement, Overage Handling")
}

Rel(projects_ctrl, projects_svc, "TypeScript", "Dependency Injection")
Rel(projects_svc, crawl_svc, "TypeScript", "Crawl Orchestration")
Rel(crawl_svc, redis, "BullMQ", "Enqueue Crawl Jobs")
Rel(seo_ctrl, keyword_svc, "TypeScript", "DI")
Rel(seo_ctrl, competitor_svc, "TypeScript", "DI")
Rel(analytics_ctrl, gsc_svc, "TypeScript", "DI")
Rel(analytics_ctrl, ga4_svc, "TypeScript", "DI")
Rel(analytics_ctrl, anomaly_svc, "TypeScript", "DI")
Rel(analytics_ctrl, report_svc, "TypeScript", "DI")
Rel(gsc_svc, redis, "BullMQ", "Enqueue Sync Jobs")
Rel(ga4_svc, redis, "BullMQ", "Enqueue Sync Jobs")
Rel(ai_ctrl, agent_registry, "TypeScript", "DI")
Rel(ai_ctrl, llm_abstraction, "TypeScript", "DI")
Rel(ai_ctrl, mcp_server, "TypeScript", "DI")
Rel(ai_ctrl, workflow_engine, "TypeScript", "DI")
Rel(agent_registry, llm_abstraction, "TypeScript", "Agent to LLM")
Rel(mcp_server, projects_svc, "TypeScript", "Tool: crawl, gsc, keywords")
Rel(mcp_server, keyword_svc, "TypeScript", "Tool: keyword research")
Rel(workflow_engine, mcp_server, "TypeScript", "Tool Execution")
Rel(workflow_engine, agent_registry, "TypeScript", "Agent Steps")
Rel(billing_ctrl, quota_svc, "TypeScript", "DI")
Rel(quota_svc, projects_svc, "TypeScript", "Quota Checks")
Rel(quota_svc, crawl_svc, "TypeScript", "Page Quota")
Rel(quota_svc, agent_registry, "TypeScript", "AI Query Quota")
```

### 2.4 Deployment Diagram

```mermaid
C4Deployment
title Deployment Diagram — Docker Compose (Dev/Staging) & Kubernetes (Prod)

Deployment_Node(docker_host, "Docker Host / Kubernetes Cluster", "Linux") {
    Container(frontend, "Frontend", "Next.js", "Port 3000")
    Container(backend, "Backend", "NestJS", "Port 4000")
    Container(worker_crawl, "Crawler Worker", "Node.js", "Scalable Replicas")
    Container(worker_audit, "Audit Worker", "Node.js", "Scalable Replicas")
    Container(worker_sync, "Sync Worker", "Node.js", "Scalable Replicas")
    Container(worker_agent, "Agent Worker", "Node.js", "Scalable Replicas")
    Container(worker_workflow, "Workflow Worker", "Node.js", "Scalable Replicas")
    Container(db, "PostgreSQL", "PostgreSQL 16", "Port 5432, Volume: pgdata")
    Container(redis, "Redis", "Redis 7", "Port 6379, Volume: redisdata")
    Container(minio, "MinIO", "MinIO Latest", "Port 9000/9001, Volume: miniodata")
    Container(nginx, "Nginx", "Nginx Latest", "Port 80/443, Reverse Proxy, SSL Termination")
}

Rel(nginx, frontend, "HTTP", "Static Assets, SSR")
Rel(nginx, backend, "HTTP", "/api/v1/*")
Rel(frontend, backend, "HTTP", "Internal API Calls")
Rel(backend, db, "TCP", "Prisma Connection Pool")
Rel(backend, redis, "TCP", "BullMQ, Cache, Sessions")
Rel(backend, minio, "HTTP", "S3 SDK")
Rel(worker_crawl, redis, "TCP", "BullMQ Consumer")
Rel(worker_crawl, db, "TCP", "Prisma")
Rel(worker_crawl, minio, "HTTP", "Snapshots")
Rel(worker_audit, redis, "TCP", "BullMQ Consumer")
Rel(worker_audit, db, "TCP", "Prisma")
Rel(worker_audit, minio, "HTTP", "Reports")
Rel(worker_sync, redis, "TCP", "BullMQ Consumer")
Rel(worker_sync, db, "TCP", "Prisma")
Rel(worker_agent, redis, "TCP", "BullMQ Consumer")
Rel(worker_agent, db, "TCP", "Prisma")
Rel(worker_workflow, redis, "TCP", "BullMQ Consumer")
Rel(worker_workflow, db, "TCP", "Prisma")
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
| `crawl` | `crawl:session`, `crawl:page` | Backend `CrawlService` | `worker-crawler` | `jobId = crawlSessionId:url`; exponential backoff, DLQ after N attempts |
| `audit` | `audit:run`, `audit:page` | Crawler completion / API | `worker-audit` | `jobId = crawlSessionId:pageId:ruleVersion` |
| `sync` | `sync:gsc`, `sync:ga4`, `sync:shopify`, `sync:wp` | Scheduler / API | `worker-sync` | Incremental cursors stored on `Integration.lastSyncAt`; per-integration lock |
| `agent` | `agent:execute` | API / workflow engine | `worker-agent` | `jobId = agentExecutionId`; token budget from `Agent.config` |
| `workflow` | `workflow:execute`, `workflow:resume` | API / approvals | `worker-workflow` | Execution `version` optimistic lock; approval pauses via persisted state |
| `report` | `report:generate` | API / scheduler | `worker-audit` (reports) or `worker-sync` | `jobId = reportId` |
| `ai-visibility` | `ai-visibility:check` | API / scheduler | `worker-agent` | `jobId = checkId` |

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

```
seo-intelligence-platform/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml              # Lint, typecheck, test, build
│   │   ├── cd-staging.yml      # Deploy to staging
│   │   ├── cd-production.yml   # Deploy to production (manual approval)
│   │   └── dependency-review.yml
│   └── dependabot.yml
├── .vscode/
│   ├── settings.json
│   ├── extensions.json
│   └── launch.json
├── docs/
│   ├── adr/                    # Architecture Decision Records
│   │   ├── 001-monorepo-structure.md
│   │   ├── 002-multi-tenancy-strategy.md
│   │   ├── 003-async-processing-bullmq.md
│   │   ├── 004-llm-abstraction-layer.md
│   │   ├── 005-human-in-the-loop-workflows.md
│   │   ├── 006-crawler-ssrf-protection.md
│   │   ├── 007-prisma-extension-rbac.md
│   │   ├── 008-api-versioning-contracts.md
│   │   └── 009-encrypted-api-credentials.md
│   ├── api/                    # OpenAPI specs (generated)
│   └── architecture/
│       ├── c4-context.mmd
│       ├── c4-container.mmd
│       ├── c4-component.mmd
│       └── c4-deployment.mmd
├── packages/
│   ├── config/                 # Shared configuration (ESLint, Prettier, TypeScript, Tailwind)
│   │   ├── eslint/
│   │   ├── prettier/
│   │   ├── typescript/
│   │   └── tailwind/
│   ├── ui/                     # Shared React components (shadcn/ui based)
│   │   ├── src/
│   │   │   ├── components/
│   │   │   ├── hooks/
│   │   │   ├── lib/
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── types/                  # Shared TypeScript types (generated from Prisma + Zod)
│   │   ├── src/
│   │   │   ├── prisma/
│   │   │   ├── api/
│   │   │   ├── domain/
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── validators/             # Shared Zod schemas (request/response validation, MCP I/O)
│   │   ├── src/
│   │   │   ├── auth/
│   │   │   ├── projects/
│   │   │   ├── crawl/
│   │   │   ├── seo/
│   │   │   ├── analytics/
│   │   │   ├── ai/
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── prisma/                 # Prisma schema, migrations, client extension
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── migrations/
│   │   ├── src/
│   │   │   ├── client.ts       # Extended PrismaClient ($extends: tenancy, soft delete)
│   │   │   ├── extensions/
│   │   │   │   ├── multi-tenancy.ts
│   │   │   │   ├── soft-delete.ts
│   │   │   │   └── audit-log.ts
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── crypto/                 # Encryption utilities (AES-256-GCM for credentials)
│   │   ├── src/
│   │   │   ├── encrypt.ts
│   │   │   ├── decrypt.ts
│   │   │   └── index.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   └── llm/                    # LLM Abstraction Layer
│       ├── src/
│       │   ├── providers/
│       │   │   ├── base.ts
│       │   │   ├── openrouter.ts
│       │   │   ├── anthropic.ts
│       │   │   └── openai.ts
│       │   ├── factory.ts
│       │   ├── prompt-sanitizer.ts
│       │   ├── types.ts
│       │   └── index.ts
│       ├── package.json
│       └── tsconfig.json
├── apps/
│   ├── frontend/               # Next.js 14+ App Router
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── (auth)/
│   │   │   │   │   ├── login/
│   │   │   │   │   ├── register/
│   │   │   │   │   └── layout.tsx
│   │   │   │   ├── (dashboard)/
│   │   │   │   │   ├── layout.tsx
│   │   │   │   │   ├── dashboard/
│   │   │   │   │   ├── projects/
│   │   │   │   │   │   ├── [id]/
│   │   │   │   │   │   │   ├── overview/
│   │   │   │   │   │   │   ├── technical-audit/
│   │   │   │   │   │   │   ├── crawling/
│   │   │   │   │   │   │   ├── keywords/
│   │   │   │   │   │   │   ├── competitors/
│   │   │   │   │   │   │   ├── backlinks/
│   │   │   │   │   │   │   ├── content/
│   │   │   │   │   │   │   ├── ecommerce/
│   │   │   │   │   │   │   ├── saas/
│   │   │   │   │   │   │   ├── structured-data/
│   │   │   │   │   │   │   ├── ai-visibility/
│   │   │   │   │   │   │   └── performance/
│   │   │   │   │   ├── ai-automation/
│   │   │   │   │   │   ├── agents/
│   │   │   │   │   │   ├── mcp-tools/
│   │   │   │   │   │   ├── workflows/
│   │   │   │   │   │   └── history/
│   │   │   │   │   ├── analytics/
│   │   │   │   │   │   ├── gsc/
│   │   │   │   │   │   ├── traffic/
│   │   │   │   │   │   ├── conversions/
│   │   │   │   │   │   └── reports/
│   │   │   │   │   ├── recommendations/
│   │   │   │   │   ├── integrations/
│   │   │   │   │   └── settings/
│   │   │   │   ├── api/              # Next.js API routes (webhooks, auth callbacks)
│   │   │   │   └── layout.tsx
│   │   │   ├── components/
│   │   │   │   ├── ui/               # shadcn/ui components
│   │   │   │   ├── charts/           # Recharts wrappers
│   │   │   │   ├── forms/            # React Hook Form + Zod
│   │   │   │   ├── crawl-visualizer/
│   │   │   │   ├── keyword-manager/
│   │   │   │   └── recommendation-center/
│   │   │   ├── lib/
│   │   │   │   ├── api-client.ts     # Generated from OpenAPI
│   │   │   │   ├── auth.ts           # NextAuth config
│   │   │   │   ├── query-client.ts   # TanStack Query setup
│   │   │   │   └── utils.ts
│   │   │   ├── hooks/
│   │   │   ├── providers/
│   │   │   └── styles/
│   │   ├── public/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── next.config.js
│   │   ├── tailwind.config.ts
│   │   └── Dockerfile
│   ├── backend/                # NestJS 10+
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.module.ts
│   │   │   ├── common/
│   │   │   │   ├── decorators/
│   │   │   │   │   ├── current-user.decorator.ts
│   │   │   │   │   ├── current-org.decorator.ts
│   │   │   │   │   └── idempotency-key.decorator.ts
│   │   │   │   ├── guards/
│   │   │   │   │   ├── jwt-auth.guard.ts
│   │   │   │   │   ├── rbac.guard.ts
│   │   │   │   │   ├── organization.guard.ts
│   │   │   │   │   └── rate-limit.guard.ts
│   │   │   │   ├── interceptors/
│   │   │   │   │   ├── transform.interceptor.ts
│   │   │   │   │   ├── cache.interceptor.ts
│   │   │   │   │   └── audit-log.interceptor.ts
│   │   │   │   ├── filters/
│   │   │   │   │   └── global-exception.filter.ts
│   │   │   │   ├── pipes/
│   │   │   │   │   └── zod-validation.pipe.ts
│   │   │   │   └── middleware/
│   │   │   │       ├── request-id.middleware.ts
│   │   │   │       └── organization-context.middleware.ts
│   │   │   ├── config/
│   │   │   │   ├── configuration.ts
│   │   │   │   ├── validation.schema.ts
│   │   │   │   └── swagger.ts
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── organizations/
│   │   │   │   ├── projects/
│   │   │   │   ├── crawl/
│   │   │   │   ├── seo/
│   │   │   │   ├── analytics/
│   │   │   │   ├── ai/
│   │   │   │   ├── billing/
│   │   │   │   └── integrations/
│   │   │   └── health/
│   │   ├── test/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── nest-cli.json
│   │   └── Dockerfile
│   ├── worker-crawler/         # Crawler BullMQ Worker
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── processors/
│   │   │   │   ├── crawl-page.processor.ts
│   │   │   │   └── crawl-session.processor.ts
│   │   │   ├── services/
│   │   │   │   ├── crawler.service.ts
│   │   │   │   ├── robots-txt.service.ts
│   │   │   │   ├── sitemap.service.ts
│   │   │   │   ├── ssrf-protection.service.ts
│   │   │   │   └── playwright.service.ts
│   │   │   └── queue/
│   │   │       └── crawl.queue.ts
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── Dockerfile
│   ├── worker-audit/           # SEO Audit Worker
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── processors/
│   │   │   │   ├── audit-page.processor.ts
│   │   │   │   └── audit-session.processor.ts
│   │   │   ├── services/
│   │   │   │   ├── audit-rules/
│   │   │   │   │   ├── on-page.rules.ts
│   │   │   │   │   ├── technical.rules.ts
│   │   │   │   │   ├── performance.rules.ts
│   │   │   │   │   └── structured-data.rules.ts
│   │   │   │   ├── schema-org.parser.ts
│   │   │   │   ├── lighthouse.service.ts
│   │   │   │   └── pagespeed.service.ts
│   │   │   └── queue/
│   │   │       └── audit.queue.ts
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── Dockerfile
│   ├── worker-sync/            # Data Sync Worker (GSC, GA4, Shopify, WP)
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── processors/
│   │   │   │   ├── gsc-sync.processor.ts
│   │   │   │   ├── ga4-sync.processor.ts
│   │   │   │   ├── shopify-sync.processor.ts
│   │   │   │   └── wp-sync.processor.ts
│   │   │   ├── services/
│   │   │   │   ├── gsc.client.ts
│   │   │   │   ├── ga4.client.ts
│   │   │   │   ├── shopify.client.ts
│   │   │   │   └── wp.client.ts
│   │   │   └── queue/
│   │   │       └── sync.queue.ts
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── Dockerfile
│   ├── worker-agent/           # AI Agent Worker
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── processors/
│   │   │   │   └── agent-execution.processor.ts
│   │   │   ├── agents/
│   │   │   │   ├── technical-seo.agent.ts
│   │   │   │   ├── keyword-research.agent.ts
│   │   │   │   ├── content-seo.agent.ts
│   │   │   │   ├── competitor-analysis.agent.ts
│   │   │   │   ├── ecommerce-seo.agent.ts
│   │   │   │   ├── geo.agent.ts
│   │   │   │   └── seo-strategy.agent.ts
│   │   │   ├── services/
│   │   │   │   ├── agent-registry.service.ts
│   │   │   │   └── prompt-templates/
│   │   │   └── queue/
│   │   │       └── agent.queue.ts
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── Dockerfile
│   └── worker-workflow/        # Workflow Engine Worker
│       ├── src/
│       │   ├── main.ts
│       │   ├── processors/
│       │   │   └── workflow-execution.processor.ts
│       │   ├── services/
│       │   │   ├── workflow-engine.service.ts
│       │   │   ├── hitl-gate.service.ts
│       │   │   ├── rollback.service.ts
│       │   │   └── mcp-client.service.ts
│       │   └── queue/
│       │       └── workflow.queue.ts
│       ├── package.json
│       ├── tsconfig.json
│       └── Dockerfile
├── docker/
│   ├── docker-compose.yml          # Full stack (dev)
│   ├── docker-compose.staging.yml
│   ├── docker-compose.prod.yml
│   ├── postgres/
│   │   └── init.sql                # Extensions, initial roles
│   ├── redis/
│   │   └── redis.conf
│   ├── minio/
│   │   └── buckets.json
│   └── nginx/
│       ├── nginx.conf
│       └── conf.d/
├── scripts/
│   ├── setup.sh                    # First-time setup
│   ├── db-migrate.sh
│   ├── db-seed.sh
│   ├── generate-types.sh           # Prisma + OpenAPI → TypeScript
│   ├── test-e2e.sh
│   └── deploy.sh
├── turbo.json                      # Turborepo config
├── package.json                    # Root workspace config
├── pnpm-workspace.yaml             # pnpm workspaces
├── tsconfig.base.json              # Base TypeScript config
├── .eslintrc.js
├── .prettierrc
├── .env.example
├── .gitignore
├── README.md
└── ARCHITECTURE.md                 # This file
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

**Next Step**: Phase 0 validated. Proceed to **Phase 1 — Foundations** (monorepo scaffolding, Docker Compose, Next.js, NestJS, Prisma, Redis/BullMQ, Auth, multi-tenancy RBAC, CI/tests) — no application code was generated during Phase 0 beyond the architecture artifacts above.
