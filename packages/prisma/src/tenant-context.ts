import { AsyncLocalStorage } from "node:async_hooks";

/** Tenant context propagated implicitly through async call chains. */
export interface TenantContext {
  organizationId: string;
  actorId?: string | null;
}

const storage = new AsyncLocalStorage<TenantContext>();

/**
 * Runs `fn` with an active tenant context. The Prisma `$extends` extension
 * (see client.ts) reads this context to enforce `organizationId` isolation.
 * HTTP: set by the organization-context interceptor. Workers/tests: explicit.
 */
export function runWithTenant<T>(context: TenantContext, fn: () => Promise<T>): Promise<T> {
  return storage.run(context, fn);
}

/** Synchronous variant (e.g. Nest interceptors returning Observables). */
export function runWithTenantSync<T>(context: TenantContext, fn: () => T): T {
  return storage.run(context, fn);
}

/** Returns the active tenant context, or `undefined` outside `runWithTenant`. */
export function getTenantContext(): TenantContext | undefined {
  return storage.getStore();
}

/**
 * Tenant-scoped models: every model carrying `organizationId`.
 * Kept in sync with prisma/schema.prisma (global models such as User,
 * Role and Permission are intentionally excluded).
 */
export const TENANT_SCOPED_MODELS = new Set<string>([
  "OrganizationMember",
  "Subscription",
  "AuditLog",
  "Notification",
  "Report",
  "Project",
  "Website",
  "WebsitePage",
  "CrawlSession",
  "CrawlResult",
  "SeoIssue",
  "SeoAudit",
  "Keyword",
  "KeywordGroup",
  "KeywordGroupKeyword",
  "KeywordRanking",
  "KeywordTarget",
  "PageLink",
  "Ga4TrafficDaily",
  "Ga4LandingPage",
  "ReportSchedule",
  "CatalogItem",
  "CmsMetadataChange",
  "ContentCluster",
  "ContentBrief",
  "AiPrompt",
  "Entity",
  "EntityMention",
  "EntityRelationship",
  "Competitor",
  "Backlink",
  "KeywordGap",
  "ContentAnalysis",
  "StructuredDataAnalysis",
  "SearchPerformance",
  "SearchQuery",
  "SearchPage",
  "AiVisibilityCheck",
  "AiVisibilityResult",
  "Integration",
  "ApiCredential",
  "Workflow",
  "WorkflowExecution",
  "WorkflowStepExecution",
  "WorkflowApproval",
  "Agent",
  "AgentExecution",
  "Recommendation",
  "RecommendationAction",
]);

/**
 * Models with a `deletedAt` column: reads exclude soft-deleted rows and
 * `delete`/`deleteMany` are rewritten to stamps instead of hard deletes.
 */
export const SOFT_DELETE_MODELS = new Set<string>([
  "Project",
  "Website",
  "WebsitePage",
  "CrawlSession",
  "Keyword",
  "KeywordGroup",
  "Competitor",
  "Integration",
  "ApiCredential",
  "Workflow",
  "Agent",
]);

/** Thrown when a tenant-scoped operation runs without a tenant context. */
export class TenantContextMissingError extends Error {
  constructor(model: string, operation: string) {
    super(`Tenant context is required for ${model}.${operation} (organizationId isolation)`);
    this.name = "TenantContextMissingError";
  }
}

/** Thrown when a record belongs to another organization or is soft-deleted. */
export class TenantRecordNotFoundError extends Error {
  constructor(model: string) {
    super(`${model} record not found`);
    this.name = "TenantRecordNotFoundError";
  }
}
