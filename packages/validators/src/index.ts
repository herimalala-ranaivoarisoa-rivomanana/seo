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

// ============================================================================
// Phase 4 — Module 3: CMS Integrations, E-commerce/SaaS, Content, Competitors, Backlinks
// ============================================================================

export const integrationTypeSchema = z.enum(["GSC", "GA4", "SHOPIFY", "WORDPRESS", "PAGESPEED", "AHREFS", "SEMRUSH"]);

const shopDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, "shopDomain must be a *.myshopify.com domain");

export const connectShopifySchema = z.object({
  shopDomain: shopDomainSchema,
  accessToken: z.string().trim().min(1).max(500),
  /** Optional Admin API base override (self-hosted proxies / local test servers). */
  apiBaseUrl: z.string().trim().url().max(2048).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).optional(),
  websiteId: z.string().min(1).optional(),
});
export type ConnectShopifyInput = z.infer<typeof connectShopifySchema>;

export const shopifyCallbackSchema = z.object({
  shop: shopDomainSchema,
  code: z.string().trim().min(1).max(500),
  name: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).optional(),
  websiteId: z.string().min(1).optional(),
});
export type ShopifyCallbackInput = z.infer<typeof shopifyCallbackSchema>;

export const connectWordpressSchema = z.object({
  siteUrl: z.string().trim().url().max(2048),
  username: z.string().trim().min(1).max(100),
  applicationPassword: z.string().min(1).max(500),
  name: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).optional(),
  websiteId: z.string().min(1).optional(),
});
export type ConnectWordpressInput = z.infer<typeof connectWordpressSchema>;

export const createMetadataChangeSchema = z
  .object({
    catalogItemId: z.string().min(1),
    title: z.string().trim().min(1).max(500).optional(),
    description: z.string().trim().max(5_000).optional(),
  })
  .strict()
  .refine((v) => v.title !== undefined || v.description !== undefined, {
    message: "Provide a new title and/or description",
  });
export type CreateMetadataChangeInput = z.infer<typeof createMetadataChangeSchema>;

export const competitorTypeSchema = z.enum(["DIRECT", "INDIRECT", "ASPIRATIONAL"]);

export const createCompetitorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/, "domain must be a valid host or URL"),
  type: competitorTypeSchema.default("DIRECT"),
});
export type CreateCompetitorInput = z.infer<typeof createCompetitorSchema>;

export const updateCompetitorSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    domain: createCompetitorSchema.shape.domain.optional(),
    type: competitorTypeSchema.optional(),
  })
  .strict();
export type UpdateCompetitorInput = z.infer<typeof updateCompetitorSchema>;

export const backlinkImportRowSchema = z.object({
  sourceUrl: z.string().trim().url().max(4096),
  targetUrl: z.string().trim().url().max(4096),
  anchorText: z.string().trim().max(1000).optional(),
  linkType: z.enum(["DOFOLLOW", "NOFOLLOW", "UGC", "SPONSORED"]).optional(),
  domainAuthority: z.number().int().min(0).max(100).optional(),
  pageAuthority: z.number().int().min(0).max(100).optional(),
  spamScore: z.number().int().min(0).max(100).optional(),
  firstSeen: z.string().datetime().optional(),
  lastSeen: z.string().datetime().optional(),
});

export const backlinkImportSchema = z.object({
  competitorId: z.string().min(1).optional(),
  source: z.enum(["csv", "api"]).default("csv"),
  rows: z.array(backlinkImportRowSchema).min(1).max(5000),
});
export type BacklinkImportInput = z.infer<typeof backlinkImportSchema>;

export const detectLostLinksSchema = z.object({
  liveSourceUrls: z.array(z.string().trim().url()).max(10_000),
});
export type DetectLostLinksInput = z.infer<typeof detectLostLinksSchema>;

export const createContentClusterSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
  pillarPageId: z.string().min(1).optional(),
  targetKeywordId: z.string().min(1).optional(),
  groupId: z.string().min(1).optional(),
});
export type CreateContentClusterInput = z.infer<typeof createContentClusterSchema>;

export const updateContentClusterSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    pillarPageId: z.string().min(1).optional().nullable(),
    targetKeywordId: z.string().min(1).optional().nullable(),
    groupId: z.string().min(1).optional().nullable(),
  })
  .strict();
export type UpdateContentClusterInput = z.infer<typeof updateContentClusterSchema>;

export const contentBriefStatusSchema = z.enum(["IDEA", "RESEARCHING", "BRIEF_READY", "IN_PRODUCTION", "PUBLISHED"]);

export const createContentBriefSchema = z.object({
  title: z.string().trim().min(1).max(300),
  keywordId: z.string().min(1).optional(),
  clusterId: z.string().min(1).optional(),
  searchIntent: searchIntentSchema.default("INFORMATIONAL"),
  targetWordCount: z.number().int().min(50).max(20_000).optional(),
  dueDate: z.string().date().optional(),
  status: contentBriefStatusSchema.optional(),
});
export type CreateContentBriefInput = z.infer<typeof createContentBriefSchema>;

export const updateContentBriefSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    searchIntent: searchIntentSchema.optional(),
    targetWordCount: z.number().int().min(50).max(20_000).optional().nullable(),
    dueDate: z.string().date().optional().nullable(),
    status: contentBriefStatusSchema.optional(),
    publishedUrl: z.string().trim().url().max(4096).optional().nullable(),
    outline: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  })
  .strict();
export type UpdateContentBriefInput = z.infer<typeof updateContentBriefSchema>;

export const generateBriefSchema = z.object({
  keywordId: z.string().min(1),
  clusterId: z.string().min(1).optional(),
  dueDate: z.string().date().optional(),
});
export type GenerateBriefInput = z.infer<typeof generateBriefSchema>;

export const rejectChangeSchema = z
  .object({
    decisionNote: z.string().trim().max(1000).optional(),
  })
  .strict();
export type RejectChangeInput = z.infer<typeof rejectChangeSchema>;

// ============================================================================
// Phase 5 — Module 4: AEO, GEO AI Visibility, Entity SEO
// ============================================================================

export const aiEngineSchema = z.enum(["PERPLEXITY", "GEMINI", "CHATGPT_SEARCH", "CLAUDE", "OPENROUTER"]);

export const connectAiProviderSchema = z.object({
  apiKey: z.string().trim().min(1).max(1000),
  model: z.string().trim().min(1).max(200).optional(),
});
export type ConnectAiProviderInput = z.infer<typeof connectAiProviderSchema>;

export const createAiPromptSchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  label: z.string().trim().max(200).optional(),
  engine: aiEngineSchema.optional(),
});
export type CreateAiPromptInput = z.infer<typeof createAiPromptSchema>;

export const updateAiPromptSchema = z
  .object({
    prompt: z.string().trim().min(1).max(2000).optional(),
    label: z.string().trim().max(200).optional().nullable(),
    engine: aiEngineSchema.optional().nullable(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type UpdateAiPromptInput = z.infer<typeof updateAiPromptSchema>;

export const runAiVisibilitySchema = z
  .object({
    promptIds: z.array(z.string().min(1)).max(100).optional(),
    engines: z.array(aiEngineSchema).max(10).optional(),
  })
  .strict();
export type RunAiVisibilityInput = z.infer<typeof runAiVisibilitySchema>;

export const entityTypeSchema = z.enum([
  "ORGANIZATION",
  "BRAND",
  "PRODUCT",
  "PERSON",
  "SOFTWARE",
  "SERVICE",
  "INDUSTRY",
  "LOCATION",
]);

export const entityIdentifiersSchema = z
  .object({
    sameAs: z.array(z.string().trim().url()).max(20).optional(),
    wikidata: z.string().trim().max(500).optional(),
    schemaUrl: z.string().trim().url().max(2048).optional(),
  })
  .strict();

export const createEntitySchema = z.object({
  name: z.string().trim().min(1).max(300),
  type: entityTypeSchema,
  description: z.string().trim().max(4000).optional(),
  canonicalUrl: z.string().trim().url().max(2048).optional(),
  identifiers: entityIdentifiersSchema.optional(),
});
export type CreateEntityInput = z.infer<typeof createEntitySchema>;

export const updateEntitySchema = z
  .object({
    name: z.string().trim().min(1).max(300).optional(),
    type: entityTypeSchema.optional(),
    description: z.string().trim().max(4000).optional().nullable(),
    canonicalUrl: z.string().trim().url().max(2048).optional().nullable(),
    identifiers: entityIdentifiersSchema.optional(),
  })
  .strict();
export type UpdateEntityInput = z.infer<typeof updateEntitySchema>;

export const createEntityMentionSchema = z.object({
  sourceUrl: z.string().trim().url().max(4096),
  pageId: z.string().min(1).optional(),
  mentionText: z.string().trim().max(2000).optional(),
  sentiment: z.enum(["POSITIVE", "NEUTRAL", "NEGATIVE"]).optional(),
});
export type CreateEntityMentionInput = z.infer<typeof createEntityMentionSchema>;

export const createEntityRelationshipSchema = z.object({
  toEntityId: z.string().min(1),
  type: z.string().trim().min(1).max(80),
});
export type CreateEntityRelationshipInput = z.infer<typeof createEntityRelationshipSchema>;

// ============================================================================
// Phase 6 — Module 5: Google integrations, Analytics, Reports
// ============================================================================

export const connectGoogleSchema = z.object({
  type: z.enum(["GSC", "GA4"]),
  accessToken: z.string().trim().min(1).max(4000),
  refreshToken: z.string().trim().min(1).max(4000).optional(),
  expiresAt: z.string().datetime().optional(),
  /** GSC property URL (https://example.com/ or sc-domain:example.com). */
  siteUrl: z.string().trim().min(1).max(2048).optional(),
  /** GA4 property id (numeric or properties/123). */
  propertyId: z.string().trim().min(1).max(200).optional(),
  apiBaseUrl: z.string().trim().url().max(2048).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).optional(),
  websiteId: z.string().min(1).optional(),
});
export type ConnectGoogleInput = z.infer<typeof connectGoogleSchema>;

export const googleCallbackSchema = z.object({
  type: z.enum(["GSC", "GA4"]),
  code: z.string().trim().min(1).max(4000),
  siteUrl: z.string().trim().min(1).max(2048).optional(),
  propertyId: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().min(1).optional(),
  websiteId: z.string().min(1).optional(),
});
export type GoogleCallbackInput = z.infer<typeof googleCallbackSchema>;

export const syncGoogleSchema = z
  .object({
    backfill: z.boolean().optional(),
    days: z.number().int().min(1).max(365).optional(),
  })
  .strict();
export type SyncGoogleInput = z.infer<typeof syncGoogleSchema>;

export const runAnomalyDetectionSchema = z
  .object({
    days: z.number().int().min(7).max(90).optional(),
  })
  .strict();
export type RunAnomalyDetectionInput = z.infer<typeof runAnomalyDetectionSchema>;

export const reportFormatSchema = z.enum(["PDF", "CSV", "XLSX"]);

export const generateReportSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    from: z.string().date(),
    to: z.string().date(),
    formats: z.array(reportFormatSchema).min(1).max(3),
  })
  .strict();
export type GenerateReportInput = z.infer<typeof generateReportSchema>;

export const createReportScheduleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  websiteId: z.string().min(1),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  formats: z.array(reportFormatSchema).min(1).max(3),
  days: z.number().int().min(1).max(365).default(28),
});
export type CreateReportScheduleInput = z.infer<typeof createReportScheduleSchema>;

export const updateReportScheduleSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).optional(),
    formats: z.array(reportFormatSchema).min(1).max(3).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export type UpdateReportScheduleInput = z.infer<typeof updateReportScheduleSchema>;

// ============================================================================
// Phase 7 — Module 6: AI Automation, Agents, Workflows & HITL
// ============================================================================

export const llmProviderIdSchema = z.enum(["OPENROUTER", "CLAUDE", "OPENAI_COMPATIBLE"]);

export const connectLlmProviderSchema = z
  .object({
    apiKey: z.string().trim().min(1),
    baseUrl: z.string().url().optional(),
    model: z.string().trim().min(1).max(200).optional(),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export type ConnectLlmProviderInput = z.infer<typeof connectLlmProviderSchema>;

export const llmPingSchema = z
  .object({
    provider: llmProviderIdSchema,
    model: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type LlmPingInput = z.infer<typeof llmPingSchema>;

export const agentTypeSchema = z.enum([
  "TECHNICAL_SEO",
  "KEYWORD_RESEARCH",
  "CONTENT_SEO",
  "COMPETITOR_ANALYSIS",
  "ECOMMERCE_SEO",
  "GEO",
  "SEO_STRATEGY",
]);

export const triggerAgentSchema = z
  .object({
    projectId: z.string().min(1),
    websiteId: z.string().min(1).optional(),
    integrationId: z.string().min(1).optional(),
    input: z.record(z.string(), z.unknown()).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    provider: llmProviderIdSchema.optional(),
  })
  .strict();
export type TriggerAgentInput = z.infer<typeof triggerAgentSchema>;

export const workflowConditionSchema = z
  .object({
    field: z.string().min(1),
    op: z.enum(["eq", "ne", "gte", "lte", "gt", "lt", "contains"]),
    value: z.union([z.string(), z.number(), z.boolean()]),
    onTrue: z.string().min(1),
    onFalse: z.string().min(1),
  })
  .strict();

export const workflowNodeSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["AGENT", "MCP_TOOL", "CONDITION", "APPROVAL", "DELAY"]),
    label: z.string().min(1),
    agentType: agentTypeSchema.optional(),
    toolName: z.string().min(1).optional(),
    toolInput: z.record(z.string(), z.unknown()).optional(),
    condition: workflowConditionSchema.optional(),
    next: z.string().min(1).optional(),
    onTrue: z.string().min(1).optional(),
    onFalse: z.string().min(1).optional(),
    maxRetries: z.number().int().min(0).max(5).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type WorkflowNodeInput = z.infer<typeof workflowNodeSchema>;

export const workflowDefinitionSchema = z
  .object({
    startNodeId: z.string().min(1),
    nodes: z.array(workflowNodeSchema).min(1).max(100),
  })
  .strict();
export type WorkflowDefinitionInput = z.infer<typeof workflowDefinitionSchema>;

export const createWorkflowSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).optional(),
    projectId: z.string().min(1).optional(),
    definition: workflowDefinitionSchema,
    isTemplate: z.boolean().optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  })
  .strict();
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;

export const updateWorkflowSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    definition: workflowDefinitionSchema.optional(),
    status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"]).optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  })
  .strict();
export type UpdateWorkflowInput = z.infer<typeof updateWorkflowSchema>;

export const executeWorkflowSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    websiteId: z.string().min(1).optional(),
    integrationId: z.string().min(1).optional(),
    input: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ExecuteWorkflowInput = z.infer<typeof executeWorkflowSchema>;

export const approvalDecisionSchema = z
  .object({
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;

// ============================================================================
// Phase 8 — Module 7: Unified SaaS Platform (recommendations, profile, billing)
// ============================================================================

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
  })
  .strict();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const listRecommendationsQuerySchema = z
  .object({
    status: z.enum(["PENDING", "APPROVED", "REJECTED", "IN_PROGRESS", "COMPLETED", "DEFERRED"]).optional(),
    priority: z.enum(["CRITICAL", "HIGH", "MEDIUM", "LOW"]).optional(),
    type: z.enum(["FIX_ISSUE", "CREATE_CONTENT", "OPTIMIZE_PAGE", "TARGET_KEYWORD", "UPDATE_SCHEMA", "DISAVOW_LINK"]).optional(),
    projectId: z.string().min(1).optional(),
    websiteId: z.string().min(1).optional(),
    assigneeId: z.string().min(1).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    unassigned: z.string().optional(),
    cursor: z.string().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type ListRecommendationsQueryInput = z.infer<typeof listRecommendationsQuerySchema>;

export const assignRecommendationSchema = z
  .object({
    userId: z.string().min(1),
  })
  .strict();
export type AssignRecommendationInput = z.infer<typeof assignRecommendationSchema>;

export const deferRecommendationSchema = z
  .object({
    dueDate: z.string().datetime().optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type DeferRecommendationInput = z.infer<typeof deferRecommendationSchema>;

export const recommendationNoteSchema = z
  .object({
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type RecommendationNoteInput = z.infer<typeof recommendationNoteSchema>;

export const billingPlanSchema = z
  .object({
    plan: z.enum(["FREE", "STARTER", "PROFESSIONAL", "AGENCY"]),
  })
  .strict();
export type BillingPlanInput = z.infer<typeof billingPlanSchema>;

export const checkoutPlanSchema = z
  .object({
    plan: z.enum(["FREE", "STARTER", "PROFESSIONAL", "AGENCY"]),
    successUrl: z.string().url().optional(),
    cancelUrl: z.string().url().optional(),
  })
  .strict();
export type CheckoutPlanInput = z.infer<typeof checkoutPlanSchema>;
