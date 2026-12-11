# ADR-002: Multi-Tenancy via Prisma Extension + OrganizationId

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Strict data isolation required for SaaS. Row-level security at database level is complex with Prisma.

## Decision

Enforce `organizationId` at application layer via a Prisma client extension (`$extends` query component). All queries automatically filtered; all creates automatically scoped. Soft deletes via `deletedAt`. The legacy `$use` middleware API referenced in the Phase 0 draft is superseded by `$extends` (Prisma 5+ recommended path); semantics are identical.

**Models requiring scoping**: Project, Website, WebsitePage, CrawlSession, CrawlResult, SeoIssue, SeoAudit, Keyword, KeywordGroup, KeywordGroupKeyword, KeywordRanking, Competitor, Backlink, KeywordGap, ContentAnalysis, StructuredDataAnalysis, SearchPerformance, SearchQuery, SearchPage, AiVisibilityCheck, AiVisibilityResult, Integration, ApiCredential, Workflow, WorkflowExecution, WorkflowStepExecution, WorkflowApproval, Agent, AgentExecution, Recommendation, RecommendationAction, Report, Notification, AuditLog, Subscription.

## Consequences

- Zero-trust: impossible to leak cross-org data via forgotten where clause
- Works with any PostgreSQL (no RLS policy management)
- Audit log captures all mutations with org context
- Must ensure the extension runs before all operations
- Raw SQL queries bypass the extension (must audit; forbid `$queryRaw` on tenant tables in code review)
