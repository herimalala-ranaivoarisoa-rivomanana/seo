/**
 * Shared domain constants and API types.
 * Permission names follow `<resource>:<action>` and are seeded into the
 * Permission table by @seo/prisma (ADR-007).
 */
export const PERMISSIONS = [
  "organization:read",
  "organization:update",
  "organization:delete",
  "member:invite",
  "member:update",
  "member:remove",
  "project:create",
  "project:read",
  "project:update",
  "project:delete",
  "website:create",
  "website:read",
  "website:update",
  "website:delete",
  "crawl:execute",
  "crawl:read",
  "issue:read",
  "issue:update",
  "keyword:create",
  "keyword:read",
  "keyword:update",
  "keyword:delete",
  "competitor:create",
  "competitor:read",
  "competitor:update",
  "competitor:delete",
  "backlink:read",
  "backlink:import",
  "analytics:read",
  "integration:create",
  "integration:read",
  "integration:sync",
  "integration:delete",
  "agent:create",
  "agent:execute",
  "agent:read",
  "mcp:execute",
  "workflow:create",
  "workflow:execute",
  "workflow:approve",
  "workflow:read",
  "recommendation:read",
  "recommendation:approve",
  "recommendation:reject",
  "report:create",
  "report:read",
  "billing:read",
  "billing:manage",
  "audit:read",
] as const;

export type PermissionName = (typeof PERMISSIONS)[number];

/** Roles seeded by @seo/prisma (SPEC.md Module 7). */
export const ROLE_NAMES = ["OWNER", "ADMIN", "SEO_MANAGER", "ANALYST", "VIEWER"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

/** BullMQ queue names (ADR-003). Job payloads always carry organizationId + idempotencyKey. */
export const QUEUE_NAMES = {
  crawl: "crawl",
  audit: "audit",
  sync: "sync",
  agent: "agent",
  workflow: "workflow",
  report: "report",
  aiVisibility: "ai-visibility",
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/** RFC 7807 Problem Details payload returned by the global exception filter. */
export interface ApiProblem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  errors?: Record<string, string[]>;
}

/** Cursor pagination parameters (ADR-008). */
export interface CursorPagination {
  cursor?: string | undefined;
  limit: number;
  direction: "forward" | "backward";
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  prevCursor: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
}
