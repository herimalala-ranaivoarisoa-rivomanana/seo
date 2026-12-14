import { z } from "zod";
import { ROLE_NAMES } from "@seo/types";

/**
 * Shared Zod schemas — single source of truth for HTTP DTO validation
 * (NestJS ZodValidationPipe) and MCP tool input/output validation (ADR-007/008).
 */

export const emailSchema = z.string().trim().toLowerCase().email().max(320);
export const passwordSchema = z.string().min(8).max(128);

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(1).max(120).optional(),
  organizationName: z.string().trim().min(1).max(120),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshInput = z.infer<typeof refreshSchema>;

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    logo: z.string().url().max(2048).optional().nullable(),
  })
  .strict();
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const roleNameSchema = z.enum(ROLE_NAMES);

export const inviteMemberSchema = z.object({
  email: emailSchema,
  roleName: roleNameSchema,
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const updateMemberRoleSchema = z.object({
  roleName: roleNameSchema,
});
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;

export const paginationSchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  direction: z.enum(["forward", "backward"]).default("forward"),
});
export type PaginationInput = z.infer<typeof paginationSchema>;

// ============================================================================
// Phase 2 — Module 1: Projects, Websites, Crawl Visualizer, Indexability, Keywords
// ============================================================================

export const projectTypeSchema = z.enum(["ECOMMERCE", "SAAS", "CONTENT", "LOCAL"]);

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  type: projectTypeSchema.default("ECOMMERCE"),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    type: projectTypeSchema.optional(),
  })
  .strict();
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const websiteTypeSchema = z.enum(["MAIN", "SUBDOMAIN", "STAGING"]);

export const createWebsiteSchema = z.object({
  url: z.string().trim().url().max(2048),
  name: z.string().trim().min(1).max(120),
  type: websiteTypeSchema.default("MAIN"),
  sitemapUrl: z.string().trim().url().max(2048).optional(),
  robotsTxtUrl: z.string().trim().url().max(2048).optional(),
});
export type CreateWebsiteInput = z.infer<typeof createWebsiteSchema>;

export const updateWebsiteSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    type: websiteTypeSchema.optional(),
    sitemapUrl: z.string().trim().url().max(2048).optional().nullable(),
    robotsTxtUrl: z.string().trim().url().max(2048).optional().nullable(),
  })
  .strict();
export type UpdateWebsiteInput = z.infer<typeof updateWebsiteSchema>;

/** Query filter for the crawl link graph: cap by crawl depth. */
export const crawlGraphQuerySchema = z.object({
  maxDepth: z.coerce.number().int().min(0).max(20).optional(),
  sessionId: z.string().min(1).optional(),
});
export type CrawlGraphQueryInput = z.infer<typeof crawlGraphQuerySchema>;

export const analyzeIndexabilitySchema = z.object({
  crawlSessionId: z.string().min(1).optional(),
});
export type AnalyzeIndexabilityInput = z.infer<typeof analyzeIndexabilitySchema>;

export const searchIntentSchema = z.enum(["INFORMATIONAL", "NAVIGATIONAL", "COMMERCIAL", "TRANSACTIONAL"]);

export const createKeywordSchema = z.object({
  term: z.string().trim().min(1).max(300),
  language: z.string().trim().min(2).max(10).default("en"),
  country: z.string().trim().min(2).max(10).default("US"),
  /** Optional — when omitted the server classifies intent automatically. */
  intent: searchIntentSchema.optional(),
  difficulty: z.number().int().min(0).max(100).optional(),
  volume: z.number().int().min(0).optional(),
  cpc: z.number().min(0).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
});
export type CreateKeywordInput = z.infer<typeof createKeywordSchema>;

export const updateKeywordSchema = z
  .object({
    term: z.string().trim().min(1).max(300).optional(),
    language: z.string().trim().min(2).max(10).optional(),
    country: z.string().trim().min(2).max(10).optional(),
    intent: searchIntentSchema.optional(),
    difficulty: z.number().int().min(0).max(100).optional().nullable(),
    volume: z.number().int().min(0).optional().nullable(),
    cpc: z.number().min(0).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  })
  .strict();
export type UpdateKeywordInput = z.infer<typeof updateKeywordSchema>;

export const bulkKeywordsSchema = z.object({
  keywords: z.array(createKeywordSchema).min(1).max(500),
});
export type BulkKeywordsInput = z.infer<typeof bulkKeywordsSchema>;

export const classifyKeywordSchema = z.object({
  term: z.string().trim().min(1).max(300),
});
export type ClassifyKeywordInput = z.infer<typeof classifyKeywordSchema>;

export const createKeywordGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "color must be a #RRGGBB hex value")
    .optional(),
  parentId: z.string().min(1).optional(),
});
export type CreateKeywordGroupInput = z.infer<typeof createKeywordGroupSchema>;

export const updateKeywordGroupSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, "color must be a #RRGGBB hex value")
      .optional()
      .nullable(),
    parentId: z.string().min(1).optional().nullable(),
  })
  .strict();
export type UpdateKeywordGroupInput = z.infer<typeof updateKeywordGroupSchema>;

export const addKeywordToGroupSchema = z.object({
  keywordId: z.string().min(1),
});
export type AddKeywordToGroupInput = z.infer<typeof addKeywordToGroupSchema>;

export const keywordTargetRoleSchema = z.enum(["PRIMARY", "SECONDARY"]);

export const createKeywordTargetSchema = z.object({
  pageId: z.string().min(1),
  role: keywordTargetRoleSchema.default("PRIMARY"),
});
export type CreateKeywordTargetInput = z.infer<typeof createKeywordTargetSchema>;

// ============================================================================
// Phase 3 — Module 2: Crawling, Technical Audit, Structured Data
// ============================================================================

export const startCrawlSchema = z
  .object({
    maxDepth: z.number().int().min(0).max(10).optional(),
    maxPages: z.number().int().min(1).max(10_000).optional(),
    renderJs: z.boolean().optional(),
    rateLimitMs: z.number().int().min(0).max(10_000).optional(),
    respectRobotsTxt: z.boolean().optional(),
  })
  .strict();
export type StartCrawlInput = z.infer<typeof startCrawlSchema>;

export const runAuditSchema = z
  .object({
    crawlSessionId: z.string().min(1).optional(),
    includePerformance: z.boolean().optional(),
  })
  .strict();
export type RunAuditInput = z.infer<typeof runAuditSchema>;

export const seoIssueStatusSchema = z.enum(["OPEN", "IN_PROGRESS", "FIXED", "IGNORED", "FALSE_POSITIVE"]);

export const updateSeoIssueSchema = z
  .object({
    status: seoIssueStatusSchema.optional(),
    assigneeId: z.string().min(1).optional().nullable(),
  })
  .strict();
export type UpdateSeoIssueInput = z.infer<typeof updateSeoIssueSchema>;

export const analyzeStructuredDataSchema = z
  .object({
    crawlSessionId: z.string().min(1).optional(),
  })
  .strict();
export type AnalyzeStructuredDataInput = z.infer<typeof analyzeStructuredDataSchema>;
