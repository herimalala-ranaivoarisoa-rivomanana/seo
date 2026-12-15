/**
 * Typed fetch client for the NestJS API (`/api/v1`).
 * Tokens live in localStorage (Phase 1); organization scope is sent via
 * `X-Organization-ID` and persisted by the organization switcher.
 */
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

const ACCESS_TOKEN_KEY = "seo.accessToken";
const REFRESH_TOKEN_KEY = "seo.refreshToken";
export const ORGANIZATION_ID_KEY = "seo.organizationId";

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  emailVerified: string | null;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    plan: string;
    role: string;
    permissions: string[];
  }>;
}

export interface OrganizationUsage {
  organizationId: string;
  projects: number;
  websites: number;
  pages: number;
  crawlSessions: number;
}

export interface ApiProblemBody {
  title?: string;
  detail?: string;
  errors?: Record<string, string[]>;
}

/** Reads the stored access token (client-only; `null` during SSR). */
export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

/** Persists the token pair returned by auth endpoints. */
export function storeTokens(accessToken: string, refreshToken: string): void {
  window.localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  window.localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
}

/** Clears tokens and the selected organization (logout). */
export function clearSession(): void {
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  window.localStorage.removeItem(ORGANIZATION_ID_KEY);
}

/** Returns the organization selected in the switcher, if any. */
export function getOrganizationId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ORGANIZATION_ID_KEY);
}

/** Persists the switcher selection. */
export function setOrganizationId(organizationId: string): void {
  window.localStorage.setItem(ORGANIZATION_ID_KEY, organizationId);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const organizationId = getOrganizationId();
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (organizationId) headers.set("x-organization-id", organizationId);

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (!response.ok) {
    let problem: ApiProblemBody = {};
    try {
      problem = (await response.json()) as ApiProblemBody;
    } catch {
      problem = {};
    }
    const fieldErrors = problem.errors ? Object.values(problem.errors).flat().join("; ") : "";
    const message = problem.detail || problem.title || fieldErrors || `Request failed (${response.status})`;
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** POST JSON helper. */
export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: JSON.stringify(body) });
}

/** PATCH JSON helper. */
export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

/** DELETE helper. */
export function apiDelete<T>(path: string): Promise<T> {
  return request<T>(path, { method: "DELETE" });
}

/** GET helper. */
export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

/** Current user profile + memberships (`GET /auth/me`). */
export function fetchMe(): Promise<UserProfile> {
  return apiGet<UserProfile>("/auth/me");
}

/** Tenant-scoped usage counters (`GET /organizations/:id/usage`). */
export function fetchOrganizationUsage(organizationId: string): Promise<OrganizationUsage> {
  return apiGet<OrganizationUsage>(`/organizations/${organizationId}/usage`);
}

// ============================================================================
// Phase 2 — Module 1: Projects, Websites, Crawl Visualizer, Indexability, Keywords
// ============================================================================

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  prevCursor: string | null;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string | null;
  type: string;
  status: string;
  createdAt: string;
  _count?: { websites: number; crawlSessions: number; keywords?: number };
}

export interface WebsiteRecord {
  id: string;
  projectId: string;
  url: string;
  name: string;
  type: string;
  status: string;
  lastCrawledAt: string | null;
  createdAt: string;
  _count?: { pages: number; crawlSessions: number };
}

export interface WebsitePageRecord {
  id: string;
  websiteId: string;
  url: string;
  canonicalUrl: string | null;
  depth: number;
  statusCode: number | null;
  title: string | null;
  metaRobots?: string | null;
  xRobotsTag?: string | null;
  isIndexable?: boolean;
  inboundLinks?: number;
  internalLinks?: number;
  website?: { id: string; name: string; url: string };
}

export interface CrawlTreeNode {
  id: string;
  url: string;
  path: string;
  depth: number;
  statusCode: number | null;
  title: string | null;
  children: CrawlTreeNode[];
}

export interface CrawlTreeResponse {
  websiteId: string;
  totalPages: number;
  maxDepth: number;
  roots: CrawlTreeNode[];
}

export interface CrawlGraphResponse {
  websiteId: string;
  nodes: Array<{
    id: string;
    url: string;
    title: string | null;
    depth: number;
    statusCode: number | null;
    canonicalUrl: string | null;
    finalUrl: string | null;
    redirectChain: Array<{ url: string; statusCode?: number }>;
    inboundLinks: number;
    outboundLinks: number;
  }>;
  edges: Array<{ fromPageId: string; toPageId: string; anchorText: string | null }>;
  summary: { pages: number; internalLinks: number; brokenPages: number; redirectedPages: number; orphanPages: number };
}

export interface CrawlSessionRecord {
  id: string;
  websiteId: string;
  status: string;
  stats: Record<string, unknown>;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  _count?: { results: number; issues: number };
}

export interface IndexabilityIssue {
  type: string;
  category: string;
  severity: string;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact?: string | null;
  effort?: string | null;
}

export interface IndexabilityEvaluation {
  pageId: string;
  url: string;
  depth: number;
  effectiveStatusCode: number | null;
  indexable: boolean;
  blockedBy: string[];
  canonicalUrl: string | null;
  isOrphan: boolean;
  inboundLinks: number;
  issues: IndexabilityIssue[];
}

export interface IndexabilityResponse {
  websiteId: string;
  generatedAt: string;
  summary: {
    totalPages: number;
    indexablePages: number;
    blockedPages: number;
    orphanPages: number;
    pagesWithIssues: number;
    totalIssues: number;
  };
  pages: IndexabilityEvaluation[];
}

export type SearchIntentValue = "INFORMATIONAL" | "NAVIGATIONAL" | "COMMERCIAL" | "TRANSACTIONAL";

export interface KeywordTargetRecord {
  id: string;
  keywordId: string;
  pageId: string;
  role: "PRIMARY" | "SECONDARY";
  page: { id: string; url: string; title: string | null; websiteId: string };
}

export interface KeywordRecord {
  id: string;
  projectId: string;
  term: string;
  language: string;
  country: string;
  intent: SearchIntentValue;
  difficulty: number | null;
  volume: number | null;
  cpc: number | null;
  tags: string[];
  groups: Array<{ group: { id: string; name: string; color: string | null } }>;
  targets: KeywordTargetRecord[];
  _count?: { rankings: number };
}

export interface KeywordGroupRecord {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  color: string | null;
  parentId: string | null;
  _count?: { keywords: number };
  keywords?: Array<{ keyword: { id: string; term: string; intent: SearchIntentValue } }>;
}

export interface IntentClassification {
  intent: SearchIntentValue;
  confidence: number;
  rationale: string;
  signals: string[];
}

export function fetchProjects(): Promise<ProjectRecord[]> {
  return apiGet<ProjectRecord[]>("/projects");
}

export function createProject(body: {
  name: string;
  description?: string | undefined;
  type: string;
}): Promise<ProjectRecord> {
  return apiPost<ProjectRecord>("/projects", body);
}

export function removeProject(projectId: string): Promise<void> {
  return apiDelete<void>(`/projects/${projectId}`);
}

export function fetchProject(projectId: string): Promise<ProjectRecord> {
  return apiGet<ProjectRecord>(`/projects/${projectId}`);
}

export function fetchWebsites(projectId: string): Promise<WebsiteRecord[]> {
  return apiGet<WebsiteRecord[]>(`/projects/${projectId}/websites`);
}

export function createWebsite(
  projectId: string,
  body: { url: string; name: string; type?: string | undefined },
): Promise<WebsiteRecord> {
  return apiPost<WebsiteRecord>(`/projects/${projectId}/websites`, body);
}

export function fetchProjectPages(projectId: string, limit = 200): Promise<WebsitePageRecord[]> {
  return apiGet<WebsitePageRecord[]>(`/projects/${projectId}/pages?limit=${limit}`);
}

export function fetchCrawlTree(websiteId: string): Promise<CrawlTreeResponse> {
  return apiGet<CrawlTreeResponse>(`/websites/${websiteId}/crawl-tree`);
}

export function fetchCrawlGraph(
  websiteId: string,
  options: { maxDepth?: number | undefined; sessionId?: string | undefined } = {},
): Promise<CrawlGraphResponse> {
  const params = new URLSearchParams();
  if (options.maxDepth !== undefined) params.set("maxDepth", String(options.maxDepth));
  if (options.sessionId) params.set("sessionId", options.sessionId);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return apiGet<CrawlGraphResponse>(`/websites/${websiteId}/crawl/graph${suffix}`);
}

export function fetchCrawlSessions(websiteId: string): Promise<CrawlSessionRecord[]> {
  return apiGet<CrawlSessionRecord[]>(`/websites/${websiteId}/crawl/sessions`);
}

export function fetchIndexability(websiteId: string): Promise<IndexabilityResponse> {
  return apiGet<IndexabilityResponse>(`/websites/${websiteId}/indexability`);
}

export function analyzeIndexability(
  websiteId: string,
  body: { crawlSessionId?: string | undefined } = {},
): Promise<{ issuesCreated: number; summary: IndexabilityResponse["summary"] }> {
  return apiPost(`/websites/${websiteId}/indexability/analyze`, body);
}

export function fetchKeywords(
  projectId: string,
  filters: { intent?: string | undefined; groupId?: string | undefined; search?: string | undefined } = {},
): Promise<CursorPage<KeywordRecord>> {
  const params = new URLSearchParams({ limit: "100" });
  if (filters.intent) params.set("intent", filters.intent);
  if (filters.groupId) params.set("groupId", filters.groupId);
  if (filters.search) params.set("search", filters.search);
  return apiGet<CursorPage<KeywordRecord>>(`/projects/${projectId}/keywords?${params.toString()}`);
}

export function createKeyword(
  projectId: string,
  body: {
    term: string;
    intent?: SearchIntentValue | undefined;
    language?: string | undefined;
    country?: string | undefined;
    volume?: number | undefined;
    difficulty?: number | undefined;
    cpc?: number | undefined;
    tags?: string[] | undefined;
  },
): Promise<KeywordRecord> {
  return apiPost<KeywordRecord>(`/projects/${projectId}/keywords`, body);
}

export function removeKeyword(keywordId: string): Promise<void> {
  return apiDelete<void>(`/keywords/${keywordId}`);
}

export function classifyIntent(projectId: string, term: string): Promise<IntentClassification> {
  return apiPost<IntentClassification>(`/projects/${projectId}/keywords/classify`, { term });
}

export function fetchKeywordGroups(projectId: string): Promise<KeywordGroupRecord[]> {
  return apiGet<KeywordGroupRecord[]>(`/projects/${projectId}/keyword-groups`);
}

export function createKeywordGroup(
  projectId: string,
  body: { name: string; color?: string | undefined; description?: string | undefined },
): Promise<KeywordGroupRecord> {
  return apiPost<KeywordGroupRecord>(`/projects/${projectId}/keyword-groups`, body);
}

export function removeKeywordGroup(groupId: string): Promise<void> {
  return apiDelete<void>(`/keyword-groups/${groupId}`);
}

export function addKeywordToGroup(groupId: string, keywordId: string): Promise<unknown> {
  return apiPost(`/keyword-groups/${groupId}/keywords`, { keywordId });
}

export function createKeywordTarget(
  keywordId: string,
  body: { pageId: string; role: "PRIMARY" | "SECONDARY" },
): Promise<KeywordTargetRecord> {
  return apiPost<KeywordTargetRecord>(`/keywords/${keywordId}/targets`, body);
}

export function removeKeywordTarget(keywordId: string, targetId: string): Promise<void> {
  return apiDelete<void>(`/keywords/${keywordId}/targets/${targetId}`);
}

// ============================================================================
// Phase 3 — Module 2: Crawling, Technical Audit, Structured Data
// ============================================================================

export interface CwvLabData {
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  performanceScore: number | null;
}

export interface CwvFieldData {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  overallCategory: string | null;
}

export interface PerformanceReport {
  status: "ok" | "degraded" | "unconfigured";
  message: string;
  pageUrl: string;
  strategy: "mobile";
  checkedAt: string;
  lab: CwvLabData | null;
  field: CwvFieldData | null;
  source: "lab+field" | "lab-only" | "unavailable";
}

export interface SeoAuditRecord {
  id: string;
  score: number;
  breakdown: {
    onPage?: { score: number; issues: number };
    technical?: { score: number; issues: number };
    performance?: PerformanceReport | null;
  };
  issueCounts: Record<string, number>;
  completedAt: string;
  crawlSessionId: string;
}

export interface SeoIssueRecord {
  id: string;
  type: string;
  category: string;
  severity: string;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact: string | null;
  effort: string | null;
  status: string;
  detectedAt: string;
  resolvedAt: string | null;
  page: { id: string; url: string; title: string | null; depth?: number } | null;
  assignee?: { id: string; email: string; name: string | null } | null;
}

export interface StructuredValidation {
  type: string | null;
  source: string;
  valid: boolean;
  missingRequired: string[];
  missingRecommended: string[];
  contentMismatches: string[];
  eligibleRichResult: boolean;
  errors: string[];
}

export interface StructuredDataResponse {
  websiteId: string;
  generatedAt: string;
  contentCheckAvailable: boolean;
  summary: {
    totalSchemas: number;
    validSchemas: number;
    invalidSchemas: number;
    eligibleRichResults: number;
    pagesWithIssues: number;
  };
  pages: Array<{
    pageId: string;
    url: string;
    title: string | null;
    analyzedAt: string;
    validations: StructuredValidation[];
    parseFailures: Array<{ source?: string; error?: string }>;
  }>;
}

export function startCrawl(
  websiteId: string,
  body: { maxDepth?: number; maxPages?: number; renderJs?: boolean; rateLimitMs?: number; respectRobotsTxt?: boolean } = {},
): Promise<CrawlSessionRecord> {
  return apiPost<CrawlSessionRecord>(`/websites/${websiteId}/crawl`, body);
}

export function pauseCrawl(sessionId: string): Promise<CrawlSessionRecord> {
  return apiPatch<CrawlSessionRecord>(`/crawl-sessions/${sessionId}/pause`, {});
}

export function resumeCrawl(sessionId: string): Promise<CrawlSessionRecord> {
  return apiPatch<CrawlSessionRecord>(`/crawl-sessions/${sessionId}/resume`, {});
}

export function cancelCrawl(sessionId: string): Promise<CrawlSessionRecord> {
  return apiPost<CrawlSessionRecord>(`/crawl-sessions/${sessionId}/cancel`, {});
}

export function runAudit(
  websiteId: string,
  body: { crawlSessionId?: string; includePerformance?: boolean } = {},
): Promise<{ issuesCreated: number; summary: Record<string, number | null> }> {
  return apiPost(`/websites/${websiteId}/audit/run`, body);
}

export function fetchLatestAudit(websiteId: string): Promise<SeoAuditRecord | null> {
  return apiGet<SeoAuditRecord | null>(`/websites/${websiteId}/audit/latest`);
}

export function fetchPerformance(websiteId: string): Promise<PerformanceReport> {
  return apiGet<PerformanceReport>(`/websites/${websiteId}/performance`);
}

export function fetchSeoIssues(
  websiteId: string,
  filters: { severity?: string; status?: string } = {},
): Promise<CursorPage<SeoIssueRecord>> {
  const params = new URLSearchParams({ limit: "100" });
  if (filters.severity) params.set("severity", filters.severity);
  if (filters.status) params.set("status", filters.status);
  return apiGet<CursorPage<SeoIssueRecord>>(`/websites/${websiteId}/seo-issues?${params.toString()}`);
}

export function fetchSeoIssue(issueId: string): Promise<SeoIssueRecord> {
  return apiGet<SeoIssueRecord>(`/seo-issues/${issueId}`);
}

export function patchSeoIssue(
  issueId: string,
  body: { status?: string; assigneeId?: string | null },
): Promise<SeoIssueRecord> {
  return apiPatch<SeoIssueRecord>(`/seo-issues/${issueId}`, body);
}

export function fetchStructuredData(websiteId: string): Promise<StructuredDataResponse> {
  return apiGet<StructuredDataResponse>(`/websites/${websiteId}/structured-data`);
}

export function analyzeStructuredData(websiteId: string): Promise<{ analyzedPages: number }> {
  return apiPost(`/websites/${websiteId}/structured-data/analyze`, {});
}

// ============================================================================
// Phase 4 — Module 3: Integrations, E-commerce, SaaS, Content, Competitors, Backlinks
// ============================================================================

export interface IntegrationStatusView {
  id: string;
  type: string;
  name: string;
  status: string;
  configured: boolean;
  connectionState: string;
  demo: boolean;
  message: string;
  lastSyncAt: string | null;
  lastError: string | null;
  config: Record<string, unknown>;
  healthDetail?: string;
  supportedProjectTypes?: string[];
  recommendedProjectTypes?: string[];
  guidanceNote?: string;
}

export interface IntegrationGuidance {
  type: string;
  supportedProjectTypes: string[];
  recommendedProjectTypes: string[];
  guidanceNote: string;
  status: "available" | "planned" | "builtin";
  activeByDefault?: boolean;
}

export function fetchIntegrationsGuidance(): Promise<IntegrationGuidance[]> {
  return apiGet<IntegrationGuidance[]>("/integrations/guidance");
}

export interface CatalogItemRecord {
  id: string;
  integrationId: string;
  kind: string;
  externalId: string;
  title: string;
  url: string | null;
  handle: string | null;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  price: number | null;
  currency: string | null;
  available: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
}

export interface MetadataChangeRecord {
  id: string;
  integrationId: string;
  catalogItemId: string | null;
  targetType: string;
  externalId: string;
  url: string | null;
  beforeState: { title?: string; description?: string };
  afterState: { title?: string; description?: string };
  status: string;
  requestedBy: string;
  approvedBy: string | null;
  decisionNote: string | null;
  error: string | null;
  appliedAt: string | null;
  createdAt: string;
  catalogItem?: { id: string; title: string; kind: string; url: string | null } | null;
}

export interface EcommerceOverview {
  websiteId: string;
  totalPages: number;
  classified: boolean;
  byType: Record<string, number>;
}

export interface SaasOverview {
  websiteId: string;
  projectId: string;
  totalPages: number;
  byType: Record<string, number>;
  gaps: Array<{ type: string; severity: string; explanation: string }>;
}

export interface IntentMapEntry {
  keywordId: string;
  term: string;
  intent: SearchIntentValue;
  targetPageId: string | null;
  targetUrl: string | null;
  pageType: string | null;
  role: string | null;
  conversionGoal: string;
  mismatch: boolean;
  mismatchReason: string | null;
}

export interface IntentMapResponse {
  projectId: string;
  entries: IntentMapEntry[];
  cannibalization: Array<{ kind: string; pageId: string | null; intent: string | null; terms: string[]; description: string }>;
  summary: { totalMappings: number; mismatches: number; unmapped: number; cannibalizationGroups: number };
}

export interface CompetitorRecord {
  id: string;
  projectId: string;
  name: string;
  domain: string;
  type: string;
  _count?: { backlinks: number; keywordGaps: number };
}

export interface BacklinkOverview {
  projectId: string;
  dataSource: string;
  note: string;
  totalBacklinks: number;
  referringDomains: number;
  lostBacklinks: number;
  activeBacklinks: number;
  averageDomainAuthority: number | null;
  byLinkType: Record<string, number>;
  topAnchors: Array<{ anchor: string; count: number; share: number }>;
}

export interface BacklinkRecord {
  id: string;
  sourceUrl: string;
  targetUrl: string;
  anchorText: string | null;
  linkType: string;
  domainAuthority: number | null;
  status: string;
  firstSeen: string;
  lastSeen: string;
  lostAt: string | null;
}

export interface ContentClusterRecord {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  pillarPageId: string | null;
  targetKeywordId: string | null;
  groupId: string | null;
  pillarPage?: { id: string; url: string; title: string | null } | null;
  targetKeyword?: { id: string; term: string; intent: string } | null;
  group?: { id: string; name: string } | null;
  _count?: { briefs: number };
}

export interface ContentBriefRecord {
  id: string;
  projectId: string;
  title: string;
  searchIntent: string;
  targetWordCount: number | null;
  outline: string[];
  internalLinks: unknown;
  status: string;
  dueDate: string | null;
  publishedUrl: string | null;
  keyword?: { id: string; term: string; intent: string } | null;
  cluster?: { id: string; name: string } | null;
}

export function fetchIntegrations(): Promise<IntegrationStatusView[]> {
  return apiGet<IntegrationStatusView[]>("/integrations");
}

export function connectShopify(body: {
  shopDomain: string;
  accessToken: string;
  name?: string;
  projectId?: string;
  websiteId?: string;
}): Promise<IntegrationStatusView> {
  return apiPost<IntegrationStatusView>("/integrations/shopify/connect", body);
}

export function connectWordpress(body: {
  siteUrl: string;
  username: string;
  applicationPassword: string;
  name?: string;
  projectId?: string;
  websiteId?: string;
}): Promise<IntegrationStatusView> {
  return apiPost<IntegrationStatusView>("/integrations/wordpress/connect", body);
}

export function fetchShopifyAuthorizeUrl(shop: string, redirectUri: string): Promise<{ configured: boolean; url: string | null; message: string }> {
  return apiGet(`/integrations/shopify/authorize-url?shop=${encodeURIComponent(shop)}&redirectUri=${encodeURIComponent(redirectUri)}`);
}

export function syncIntegration(integrationId: string): Promise<{ jobId: string; status: string }> {
  return apiPost(`/integrations/${integrationId}/sync`, {});
}

export function fetchCatalog(integrationId: string): Promise<CursorPage<CatalogItemRecord>> {
  return apiGet<CursorPage<CatalogItemRecord>>(`/integrations/${integrationId}/catalog?limit=100`);
}

export function createMetadataChange(
  integrationId: string,
  body: { catalogItemId: string; title?: string; description?: string },
): Promise<MetadataChangeRecord> {
  return apiPost<MetadataChangeRecord>(`/integrations/${integrationId}/metadata-changes`, body);
}

export function fetchMetadataChanges(integrationId: string): Promise<CursorPage<MetadataChangeRecord>> {
  return apiGet<CursorPage<MetadataChangeRecord>>(`/integrations/${integrationId}/metadata-changes?limit=50`);
}

export function approveMetadataChange(changeId: string): Promise<MetadataChangeRecord> {
  return apiPost<MetadataChangeRecord>(`/metadata-changes/${changeId}/approve`, {});
}

export function rejectMetadataChange(changeId: string): Promise<MetadataChangeRecord> {
  return apiPost<MetadataChangeRecord>(`/metadata-changes/${changeId}/reject`, {});
}

export function runEcommerceAudit(websiteId: string): Promise<{ issuesCreated: number; pagesByType: Record<string, number> }> {
  return apiPost(`/websites/${websiteId}/ecommerce/audit`, {});
}

export function fetchEcommerceOverview(websiteId: string): Promise<EcommerceOverview> {
  return apiGet<EcommerceOverview>(`/websites/${websiteId}/ecommerce/overview`);
}

export function optimizeCatalogItemPreview(itemId: string): Promise<{ issues: SeoIssueRecord[]; recommendation: unknown }> {
  return apiGet(`/integrations/catalog/${itemId}/optimizer`);
}

export function analyzeCatalogItem(itemId: string): Promise<{ issues: SeoIssueRecord[]; recommendation: unknown }> {
  return apiPost(`/integrations/catalog/${itemId}/analyze`, {});
}

export function fetchSaasOverview(websiteId: string): Promise<SaasOverview> {
  return apiGet<SaasOverview>(`/websites/${websiteId}/saas/overview`);
}

export function runSaasAudit(websiteId: string): Promise<{ issuesCreated: number; pagesByType: Record<string, number> }> {
  return apiPost(`/websites/${websiteId}/saas/audit`, {});
}

export function fetchIntentMap(projectId: string): Promise<IntentMapResponse> {
  return apiGet<IntentMapResponse>(`/projects/${projectId}/intent-map`);
}

export function fetchCompetitors(projectId: string): Promise<CompetitorRecord[]> {
  return apiGet<CompetitorRecord[]>(`/projects/${projectId}/competitors`);
}

export function createCompetitor(
  projectId: string,
  body: { name: string; domain: string; type?: string },
): Promise<CompetitorRecord> {
  return apiPost<CompetitorRecord>(`/projects/${projectId}/competitors`, body);
}

export function removeCompetitor(competitorId: string): Promise<void> {
  return apiDelete<void>(`/competitors/${competitorId}`);
}

export function crawlCompetitor(competitorId: string): Promise<CrawlSessionRecord> {
  return apiPost<CrawlSessionRecord>(`/competitors/${competitorId}/crawl`, {});
}

export function fetchCompetitorCompare(projectId: string): Promise<{
  comparisons: Array<{
    competitor: { id: string; name: string; domain: string; type: string };
    measured: {
      structure: { own: { totalPages: number; byType: Record<string, number> }; competitor: { totalPages: number; byType: Record<string, number> } };
      keywordGaps: Array<{ keyword: string; intent: string; gapType: string; competitorPosition: number | null; ourPosition: number | null }>;
      positioningGaps: string[];
    };
    externalEstimates: null;
    externalEstimatesNote: string;
  }>;
}> {
  return apiGet(`/projects/${projectId}/competitors/compare`);
}

export function importBacklinks(
  projectId: string,
  body: { source: "csv" | "api"; rows: Array<{ sourceUrl: string; targetUrl: string; anchorText?: string; linkType?: string }> },
): Promise<{ imported: number; updated: number; requested: number }> {
  return apiPost(`/projects/${projectId}/backlinks/import`, body);
}

export function fetchBacklinkOverview(projectId: string): Promise<BacklinkOverview> {
  return apiGet<BacklinkOverview>(`/projects/${projectId}/backlinks/overview`);
}

export function fetchBacklinks(projectId: string, status?: string): Promise<CursorPage<BacklinkRecord>> {
  const params = new URLSearchParams({ limit: "100" });
  if (status) params.set("status", status);
  return apiGet<CursorPage<BacklinkRecord>>(`/projects/${projectId}/backlinks?${params.toString()}`);
}

export function detectLostBacklinks(projectId: string, liveSourceUrls: string[]): Promise<{ checked: number; markedLost: number; stillActive: number }> {
  return apiPost(`/projects/${projectId}/backlinks/detect-lost`, { liveSourceUrls });
}

export function fetchContentClusters(projectId: string): Promise<ContentClusterRecord[]> {
  return apiGet<ContentClusterRecord[]>(`/projects/${projectId}/content-clusters`);
}

export function createContentCluster(
  projectId: string,
  body: { name: string; description?: string; targetKeywordId?: string; groupId?: string },
): Promise<ContentClusterRecord> {
  return apiPost<ContentClusterRecord>(`/projects/${projectId}/content-clusters`, body);
}

export function fetchClusterAuthority(projectId: string): Promise<{
  clusters: Array<{ clusterId: string; name: string; keywordCount: number; rankedKeywords: number; authorityScore: number | null; authorityNote: string; briefCount: number }>;
}> {
  return apiGet(`/projects/${projectId}/content-clusters/authority`);
}

export function generateContentBrief(
  projectId: string,
  body: { keywordId: string; clusterId?: string; dueDate?: string },
): Promise<ContentBriefRecord> {
  return apiPost<ContentBriefRecord>(`/projects/${projectId}/content-briefs/generate`, body);
}

export function fetchContentBriefs(projectId: string): Promise<CursorPage<ContentBriefRecord>> {
  return apiGet<CursorPage<ContentBriefRecord>>(`/projects/${projectId}/content-briefs?limit=100`);
}

export function patchContentBrief(
  briefId: string,
  body: { status?: string; dueDate?: string | null; publishedUrl?: string | null },
): Promise<ContentBriefRecord> {
  return apiPatch<ContentBriefRecord>(`/content-briefs/${briefId}`, body);
}

export function fetchEditorialCalendar(projectId: string, month: string): Promise<{ byDate: Record<string, ContentBriefRecord[]>; total: number }> {
  return apiGet(`/projects/${projectId}/editorial-calendar?month=${month}`);
}

export interface SearchSeriesPoint {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface AnalyticsComparison {
  current: { from: string; to: string; totals: { clicks: number; impressions: number; ctr: number; position: number } };
  previous: { from: string; to: string; totals: { clicks: number; impressions: number; ctr: number; position: number } };
  deltas: { clicksPct: number | null; impressionsPct: number | null; ctrPct: number | null; positionChange: number };
  winningPages: Array<{ key: string; clicks: number; previousClicks: number; deltaClicks: number }>;
  losingPages: Array<{ key: string; clicks: number; previousClicks: number; deltaClicks: number }>;
  emergingQueries: Array<{ query: string; clicks: number; impressions: number; position: number }>;
  strikingDistance: Array<{ query: string; position: number; impressions: number; clicks: number }>;
  cannibalization: Array<{ pageUrl: string; intent: string; keywords: string[] }>;
}

export interface Ga4Overview {
  websiteId: string;
  from: string;
  to: string;
  synced: boolean;
  totals: { sessions: number; users: number; conversions: number; totalRevenue: number };
  dailySeries: Array<{ date: string; sessions: number; users: number; conversions: number; totalRevenue: number }>;
  topLandingPages: Array<{ landingPage: string; sessions: number; conversions: number; totalRevenue: number; conversionRate: number }>;
  note?: string;
}

export interface ReportRecord {
  id: string;
  name: string;
  type: string;
  format: string[];
  status: string;
  fileUrl: string | null;
  generatedAt: string | null;
  createdAt: string;
  config: { websiteId?: string; from?: string; to?: string; scheduleId?: string; error?: string };
}

export interface ReportScheduleRecord {
  id: string;
  name: string;
  frequency: string;
  formats: string[];
  isActive: boolean;
  config: { days?: number; repeatJobKey?: string };
  website: { id: string; url: string; name: string } | null;
}

function rangeParams(from?: string, to?: string): string {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function fetchSearchPerformance(websiteId: string, from?: string, to?: string): Promise<{ series: SearchSeriesPoint[]; totals: SearchSeriesPoint }> {
  return apiGet(`/websites/${websiteId}/analytics/search-performance${rangeParams(from, to)}`);
}

export function fetchTopQueries(websiteId: string, from?: string, to?: string): Promise<{ queries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }> }> {
  return apiGet(`/websites/${websiteId}/analytics/queries${rangeParams(from, to)}`);
}

export function fetchTopPages(websiteId: string, from?: string, to?: string): Promise<{ pages: Array<{ pageUrl: string; clicks: number; impressions: number; ctr: number; position: number }> }> {
  return apiGet(`/websites/${websiteId}/analytics/pages${rangeParams(from, to)}`);
}

export function fetchAnalyticsComparison(websiteId: string, from?: string, to?: string): Promise<AnalyticsComparison> {
  return apiGet<AnalyticsComparison>(`/websites/${websiteId}/analytics/comparison${rangeParams(from, to)}`);
}

export function fetchGa4Overview(websiteId: string, from?: string, to?: string): Promise<Ga4Overview> {
  return apiGet<Ga4Overview>(`/websites/${websiteId}/analytics/ga4${rangeParams(from, to)}`);
}

export function detectAnomalies(websiteId: string): Promise<{ status: string; anomalies: SeoIssueRecord[]; issuesCreated: number; message?: string }> {
  return apiPost(`/websites/${websiteId}/analytics/anomalies/detect`, {});
}

export function fetchAnomalies(websiteId: string): Promise<SeoIssueRecord[]> {
  return apiGet<SeoIssueRecord[]>(`/websites/${websiteId}/analytics/anomalies`);
}

export function generateWebsiteReport(
  websiteId: string,
  body: { from: string; to: string; formats: string[]; name?: string },
): Promise<{ reports: ReportRecord[] }> {
  return apiPost(`/websites/${websiteId}/reports/generate`, body);
}

export function fetchWebsiteReports(websiteId: string): Promise<CursorPage<ReportRecord>> {
  return apiGet<CursorPage<ReportRecord>>(`/websites/${websiteId}/reports?limit=50`);
}

export function downloadReport(reportId: string): Promise<{ url: string; fileName: string }> {
  return apiGet(`/reports/${reportId}/download`);
}

export function createReportSchedule(
  projectId: string,
  body: { name: string; websiteId: string; frequency: string; formats: string[]; days?: number },
): Promise<ReportScheduleRecord> {
  return apiPost<ReportScheduleRecord>(`/projects/${projectId}/report-schedules`, body);
}

export function fetchReportSchedules(projectId: string): Promise<ReportScheduleRecord[]> {
  return apiGet<ReportScheduleRecord[]>(`/projects/${projectId}/report-schedules`);
}

export function patchReportSchedule(scheduleId: string, body: { isActive?: boolean; name?: string; frequency?: string; formats?: string[] }): Promise<ReportScheduleRecord> {
  return apiPatch<ReportScheduleRecord>(`/report-schedules/${scheduleId}`, body);
}

export function deleteReportSchedule(scheduleId: string): Promise<void> {
  return apiDelete<void>(`/report-schedules/${scheduleId}`);
}

export function connectGoogle(body: {
  type: "GSC" | "GA4";
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  siteUrl?: string;
  propertyId?: string;
  projectId?: string;
  websiteId?: string;
}): Promise<IntegrationStatusView> {
  return apiPost<IntegrationStatusView>("/integrations/google/connect", body);
}

export function fetchGoogleAuthorizeUrl(type: "GSC" | "GA4", redirectUri?: string): Promise<{ configured: boolean; url: string | null; message: string }> {
  const params = new URLSearchParams({ type });
  if (redirectUri) params.set("redirectUri", redirectUri);
  return apiGet(`/integrations/google/authorize-url?${params.toString()}`);
}

export function fetchLinkSuggestions(websiteId: string): Promise<{
  orphanCount: number;
  suggestions: Array<{
    orphanPage: { id: string; url: string; title: string | null };
    suggestedFrom: Array<{ pageId: string; url: string; anchorSuggestion: string; reason: string }>;
  }>;
}> {
  return apiGet(`/websites/${websiteId}/link-suggestions`);
}

// ============================================================================
// Phase 5 — Module 4: AEO, GEO AI Visibility, Entity SEO
// ============================================================================

export interface AeoEvaluation {
  pageId: string;
  url: string;
  score: number;
  breakdown: {
    directAnswer: number;
    qaBlocks: number;
    definitions: number;
    structuredContent: number;
    citationsTrust: number;
    intentCoverage: number;
  };
  issues: SeoIssueRecord[];
}

export interface AeoOverview {
  websiteId: string;
  totalPages: number;
  averageScore: number;
  disclaimer: string;
  pages: AeoEvaluation[];
}

export interface AiProviderView {
  id: string;
  displayName: string;
  grounded: boolean;
  defaultModel: string;
  description: string;
  configured: boolean;
  connectionState: string;
  demo: boolean;
}

export interface AiVisibilityDashboard {
  projectId: string;
  demo: boolean;
  message?: string;
  providers: AiProviderView[];
  totalChecks: number;
  brandMentionRate: number | null;
  byEngine: Array<{ engine: string; checks: number; mentions: number; mentionRate: number; citations: number }>;
  topCitedUrls: Array<{ url: string; count: number }>;
  competitorShareOfVoice: Array<{ competitor: string; mentions: number; share: number }>;
  recentChecks: Array<{
    id: string;
    engine: string;
    query: string;
    brandMentioned: boolean;
    citations: Array<{ url: string; title?: string }>;
    sentiment: string | null;
    checkedAt: string;
  }>;
}

export interface AiPromptRecord {
  id: string;
  prompt: string;
  label: string | null;
  engine: string | null;
  isActive: boolean;
}

export interface EntityRecord {
  id: string;
  projectId: string | null;
  name: string;
  type: string;
  description: string | null;
  canonicalUrl: string | null;
  identifiers: { sameAs?: string[]; wikidata?: string; schemaUrl?: string };
  _count?: { mentions: number; relsFrom?: number; relsTo?: number };
}

export interface EntityGraphResponse {
  projectId: string;
  nodes: Array<{
    id: string;
    name: string;
    type: string;
    description: string | null;
    canonicalUrl: string | null;
    identifiers: { sameAs?: string[]; wikidata?: string; schemaUrl?: string };
    mentionCount: number;
  }>;
  edges: Array<{ id: string; fromEntityId: string; toEntityId: string; type: string }>;
}

export interface EntityConsistencyResponse {
  projectId: string;
  entityCount: number;
  alerts: Array<{
    type: string;
    severity: string;
    entityId: string | null;
    entityName: string | null;
    description: string;
    suggestion: string;
  }>;
}

export function fetchAeoOverview(websiteId: string): Promise<AeoOverview> {
  return apiGet<AeoOverview>(`/websites/${websiteId}/aeo`);
}

export function runAeoAudit(websiteId: string): Promise<{ issuesCreated: number; averageScore: number; pagesEvaluated: number }> {
  return apiPost(`/websites/${websiteId}/aeo/audit`, {});
}

export function fetchAiProviders(projectId: string): Promise<{ providers: AiProviderView[]; demo: boolean; message?: string }> {
  return apiGet(`/projects/${projectId}/ai-search/providers`);
}

export function connectAiProvider(projectId: string, providerId: string, apiKey: string, model?: string): Promise<unknown> {
  return apiPost(`/projects/${projectId}/ai-search/providers/${providerId}/connect`, {
    apiKey,
    ...(model ? { model } : {}),
  });
}

export function disconnectAiProvider(projectId: string, providerId: string): Promise<void> {
  return apiDelete<void>(`/projects/${projectId}/ai-search/providers/${providerId}`);
}

export function fetchAiPrompts(projectId: string): Promise<CursorPage<AiPromptRecord>> {
  return apiGet<CursorPage<AiPromptRecord>>(`/projects/${projectId}/ai-prompts?limit=100`);
}

export function createAiPrompt(projectId: string, prompt: string): Promise<AiPromptRecord> {
  return apiPost<AiPromptRecord>(`/projects/${projectId}/ai-prompts`, { prompt });
}

export function removeAiPrompt(promptId: string): Promise<void> {
  return apiDelete<void>(`/ai-prompts/${promptId}`);
}

export function runAiVisibilityChecks(
  projectId: string,
  body: { promptIds?: string[]; engines?: string[] } = {},
): Promise<{ status: string; demo: boolean; queued: number; message?: string }> {
  return apiPost(`/projects/${projectId}/ai-visibility/check`, body);
}

export function fetchAiVisibilityDashboard(projectId: string): Promise<AiVisibilityDashboard> {
  return apiGet<AiVisibilityDashboard>(`/projects/${projectId}/ai-visibility`);
}

export function fetchAiVisibilityTrends(
  projectId: string,
  engine?: string,
  days = 30,
): Promise<{ series: Array<{ date: string; engine: string; visibilityScore: number; mentionCount: number; citationCount: number }> }> {
  const params = new URLSearchParams({ days: String(days) });
  if (engine) params.set("engine", engine);
  return apiGet(`/projects/${projectId}/ai-visibility/trends?${params.toString()}`);
}

export function fetchEntities(projectId: string): Promise<EntityRecord[]> {
  return apiGet<EntityRecord[]>(`/projects/${projectId}/entities`);
}

export function createEntity(
  projectId: string,
  body: { name: string; type: string; description?: string; canonicalUrl?: string; identifiers?: { sameAs?: string[]; wikidata?: string } },
): Promise<EntityRecord> {
  return apiPost<EntityRecord>(`/projects/${projectId}/entities`, body);
}

export function extractEntities(websiteId: string): Promise<{ entitiesFound: number; mentionsCreated: number }> {
  return apiPost(`/websites/${websiteId}/entities/extract`, {});
}

export function fetchEntityGraph(projectId: string): Promise<EntityGraphResponse> {
  return apiGet<EntityGraphResponse>(`/projects/${projectId}/entities/graph`);
}

export function fetchEntityConsistency(projectId: string): Promise<EntityConsistencyResponse> {
  return apiGet<EntityConsistencyResponse>(`/projects/${projectId}/entities/consistency`);
}

export function createEntityRelationship(
  fromEntityId: string,
  body: { toEntityId: string; type: string },
): Promise<unknown> {
  return apiPost(`/entities/${fromEntityId}/relationships`, body);
}

export function removeEntityRelationship(relationshipId: string): Promise<void> {
  return apiDelete<void>(`/entity-relationships/${relationshipId}`);
}

export function fetchEntityMentions(entityId: string): Promise<CursorPage<{ id: string; sourceUrl: string; mentionText: string | null; sentiment: string | null; detectedAt: string }>> {
  return apiGet(`/entities/${entityId}/mentions?limit=50`);
}

// ============================================================================
// Phase 7 — Module 6: AI Automation, LLM Routing, MCP Tools, Workflows & HITL
// ============================================================================

export interface LlmProviderView {
  id: string;
  displayName: string;
  description: string;
  defaultModel: string;
  suggestedModels: string[];
  configured: boolean;
  source: "organization-credential" | "environment" | "unconfigured";
  envApiKeyName: string;
}

export interface AiAgentRecord {
  id: string;
  name: string;
  type: string;
  description: string | null;
  isActive: boolean;
  isSystem: boolean;
  allowedTools: string[];
  groundingTools: string[];
}

export interface AgentExecutionRecord {
  id: string;
  agentId: string;
  projectId: string | null;
  status: string;
  input: Record<string, unknown>;
  output: {
    steps?: Array<Record<string, unknown>>;
    summary?: string;
    recommendationsCreated?: number;
    recommendationIds?: string[];
    provider?: string;
    model?: string;
    source?: string;
  } | null;
  tokensUsed: Record<string, unknown> | null;
  costUsd: number | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  agent?: { id: string; name: string; type: string };
  recommendations?: Array<{ id: string; title: string; status: string; priority: string }>;
}

export interface McpToolView {
  name: string;
  description: string;
  scope: "read" | "write";
  requiredPermissions: string[];
  inputSchema: Record<string, unknown>;
}

export interface McpToolsResponse {
  servers: Array<{ server: string; tools: McpToolView[] }>;
  totalTools: number;
}

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string | null;
  status: string;
  isTemplate: boolean;
  projectId: string | null;
  version: number;
  tags: string[];
  definition: { startNodeId: string; nodes: Array<Record<string, unknown>> };
}

export interface WorkflowExecutionRecord {
  id: string;
  workflowId: string;
  projectId: string | null;
  status: string;
  currentNodeId: string | null;
  input: Record<string, unknown>;
  context: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  workflow?: { id: string; name: string };
  steps?: Array<{ id: string; nodeId: string; nodeType: string; name: string; status: string; retryCount: number; output: Record<string, unknown> | null }>;
  approvals?: WorkflowApprovalRecord[];
}

export interface WorkflowApprovalRecord {
  id: string;
  title: string;
  description: string | null;
  status: string;
  beforeState: Record<string, unknown>;
  afterState: Record<string, unknown>;
  executionId: string | null;
  workflowId: string | null;
  workflow?: { id: string; name: string } | null;
  createdAt: string;
}

export function fetchLlmProviders(): Promise<{ providers: LlmProviderView[]; demo: boolean; message?: string }> {
  return apiGet("/llm/providers");
}

export function connectLlmProvider(providerId: string, body: { apiKey: string; baseUrl?: string; model?: string; name?: string }): Promise<unknown> {
  return apiPost(`/llm/providers/${providerId}/connect`, body);
}

export function disconnectLlmProvider(providerId: string): Promise<void> {
  return apiDelete<void>(`/llm/providers/${providerId}`);
}

export function pingLlmProvider(providerId: string, model?: string): Promise<{ provider: string; model: string; source: string; responseText: string; message: string }> {
  return apiPost("/llm/ping", { provider: providerId, ...(model ? { model } : {}) });
}

export function fetchProjectAgents(projectId: string): Promise<{ projectId: string; agents: AiAgentRecord[] }> {
  return apiGet(`/projects/${projectId}/agents`);
}

export function triggerAgent(
  projectId: string,
  agentRef: string,
  body: { websiteId?: string; integrationId?: string; input?: Record<string, unknown>; provider?: string; model?: string },
): Promise<{ executionId: string; jobId: string; agentId: string; agentType: string; status: string }> {
  return apiPost(`/projects/${projectId}/agents/${encodeURIComponent(agentRef)}/execute`, { projectId, ...body });
}

export function fetchAgentExecutions(projectId: string): Promise<CursorPage<AgentExecutionRecord>> {
  return apiGet(`/projects/${projectId}/agent-executions?limit=50`);
}

export function fetchAgentExecution(executionId: string): Promise<AgentExecutionRecord> {
  return apiGet(`/agent-executions/${executionId}`);
}

export function fetchMcpTools(): Promise<McpToolsResponse> {
  return apiGet("/mcp/tools");
}

export function callMcpTool(toolName: string, args: Record<string, unknown>): Promise<{ tool: string; ok: boolean; data?: unknown; error?: string }> {
  return apiPost(`/mcp/tools/${encodeURIComponent(toolName)}/call`, { arguments: args });
}

export function fetchWorkflows(projectId?: string): Promise<{ templates: WorkflowRecord[]; workflows: WorkflowRecord[] }> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return apiGet(`/workflows${qs}`);
}

export function createWorkflow(body: { name: string; description?: string; projectId?: string; definition: unknown; tags?: string[] }): Promise<WorkflowRecord> {
  return apiPost<WorkflowRecord>("/workflows", body);
}

export function patchWorkflow(workflowId: string, body: { status?: string; definition?: unknown; name?: string }): Promise<WorkflowRecord> {
  return apiPatch<WorkflowRecord>(`/workflows/${workflowId}`, body);
}

export function executeWorkflow(workflowId: string, body: { projectId?: string; websiteId?: string; integrationId?: string; input?: Record<string, unknown> }): Promise<{ executionId: string; jobId: string; status: string }> {
  return apiPost(`/workflows/${workflowId}/execute`, body);
}

export function fetchWorkflowExecutions(projectId?: string): Promise<CursorPage<WorkflowExecutionRecord>> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}&limit=50` : "?limit=50";
  return apiGet(`/workflow-executions${qs}`);
}

export function fetchWorkflowExecution(executionId: string): Promise<WorkflowExecutionRecord> {
  return apiGet(`/workflow-executions/${executionId}`);
}

export function rollbackWorkflowExecution(executionId: string): Promise<{ executionId: string; jobId: string; status: string }> {
  return apiPost(`/workflow-executions/${executionId}/rollback`, {});
}

export function fetchWorkflowApprovals(status = "PENDING"): Promise<WorkflowApprovalRecord[]> {
  return apiGet(`/workflow-approvals?status=${status}`);
}

export function approveWorkflowApproval(approvalId: string, note?: string): Promise<WorkflowApprovalRecord> {
  return apiPost(`/workflow-approvals/${approvalId}/approve`, note ? { note } : {});
}

export function rejectWorkflowApproval(approvalId: string, note?: string): Promise<WorkflowApprovalRecord> {
  return apiPost(`/workflow-approvals/${approvalId}/reject`, note ? { note } : {});
}

// ============================================================================
// Phase 8 — Module 7: Executive Dashboard, Recommendation Center,
// Notifications, Billing & Quotas, Settings
// ============================================================================

export interface ExecutiveDashboard {
  organization: { name: string | null; plan: string };
  totals: { websites: number; projects: number };
  seoHealth: { averageScore: number | null; source: string };
  organic28d: {
    windowDays: number; clicks: number; impressions: number; ctr: number; position: number;
    ga4: { sessions: number; users: number; conversions: number; totalRevenue: number };
  };
  openIssues: { total: number; bySeverity: Record<string, number> };
  aiVisibility: { score: number | null };
  topRecommendations: Array<{
    id: string; title: string; type: string; priority: string;
    impactScore: number; effortScore: number; projectId: string | null; websiteId: string | null;
    project: { id: string; name: string } | null;
  }>;
  recentAgentActivity: Array<{
    id: string; status: string; costUsd: number | null; createdAt: string;
    agent: { id: string; name: string; type: string };
  }>;
  sources: {
    technicalAudits: { synced: boolean; auditedWebsites: number };
    searchConsole: { synced: boolean };
    ga4: { synced: boolean };
    aiVisibility: { synced: boolean };
  };
  demo: boolean;
  message?: string;
  generatedAt: string;
}

export interface RecommendationRecord {
  id: string;
  title: string;
  description: string;
  rationale: string;
  type: string;
  status: string;
  priority: string;
  impactScore: number;
  effortScore: number;
  projectId: string | null;
  websiteId: string | null;
  assigneeId: string | null;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
  project: { id: string; name: string } | null;
  website: { id: string; name: string; url: string } | null;
  assignee: { id: string; name: string | null; email: string } | null;
}

export interface NotificationRecord {
  id: string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown>;
  readAt: string | null;
  userId: string | null;
  createdAt: string;
}

export interface BillingPlanInfo {
  plan: string;
  limits: Record<string, number>;
  current: boolean;
  purchasableViaStripe: boolean;
}

export interface BillingUsageInfo {
  plan: string;
  nextPlan: string | null;
  periodStart: string;
  limits: Record<string, number>;
  usage: Record<string, { current: number; limit: number; remaining: number; percent: number; monthly: boolean }>;
}

export interface OrganizationMemberRecord {
  id: string;
  userId: string;
  joinedAt: string;
  user: { id: string; email: string; name: string | null };
  role: { id: string; name: string };
}

export function fetchExecutiveDashboard(): Promise<ExecutiveDashboard> {
  return apiGet("/dashboard/executive");
}

export function fetchRecommendations(params: {
  status?: string; priority?: string; type?: string; projectId?: string; websiteId?: string;
  assigneeId?: string; search?: string; unassigned?: boolean;
}): Promise<CursorPage<RecommendationRecord>> {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") qs.set(key, String(value));
  }
  qs.set("limit", "100");
  return apiGet(`/recommendations?${qs.toString()}`);
}

export function fetchRecommendation(id: string): Promise<RecommendationRecord & { auditTrail: Array<Record<string, unknown>> }> {
  return apiGet(`/recommendations/${id}`);
}

export function acceptRecommendation(id: string, note?: string): Promise<RecommendationRecord> {
  return apiPost(`/recommendations/${id}/accept`, note ? { note } : {});
}

export function rejectRecommendation(id: string, note?: string): Promise<RecommendationRecord> {
  return apiPost(`/recommendations/${id}/reject`, note ? { note } : {});
}

export function deferRecommendation(id: string, body: { dueDate?: string; note?: string }): Promise<RecommendationRecord> {
  return apiPost(`/recommendations/${id}/defer`, body);
}

export function assignRecommendation(id: string, userId: string): Promise<RecommendationRecord> {
  return apiPost(`/recommendations/${id}/assign`, { userId });
}

export function completeRecommendation(id: string, note?: string): Promise<RecommendationRecord> {
  return apiPost(`/recommendations/${id}/complete`, note ? { note } : {});
}

export function verifyRecommendation(id: string, note?: string): Promise<{ recommendationId: string; verified: boolean; evidence: string; checkedAt: string }> {
  return apiPost(`/recommendations/${id}/verify`, note ? { note } : {});
}

export function fetchNotifications(params: { type?: string; unreadOnly?: boolean }): Promise<CursorPage<NotificationRecord>> {
  const qs = new URLSearchParams({ limit: "100" });
  if (params.type) qs.set("type", params.type);
  if (params.unreadOnly) qs.set("unreadOnly", "true");
  return apiGet(`/notifications?${qs.toString()}`);
}

export function fetchUnreadNotificationCount(): Promise<{ unread: number }> {
  return apiGet("/notifications/unread-count");
}

export function markNotificationRead(id: string): Promise<NotificationRecord> {
  return apiPatch(`/notifications/${id}/read`, {});
}

export function markAllNotificationsRead(): Promise<{ updated: number }> {
  return apiPatch("/notifications/read-all", {});
}

export function fetchNotificationChannels(): Promise<{ email: { provider: string; configured: boolean } }> {
  return apiGet("/notifications/channels");
}

export function fetchBillingPlans(): Promise<{ currentPlan: string; nextPlan: string | null; provider: string; billingConfigured: boolean; plans: BillingPlanInfo[] }> {
  return apiGet("/billing/plans");
}

export function fetchBillingUsage(): Promise<BillingUsageInfo> {
  return apiGet("/billing/usage");
}

export function fetchBillingSubscription(): Promise<{ plan: string; provider: string; billingConfigured: boolean; mode: string; subscription: Record<string, unknown> | null }> {
  return apiGet("/billing/subscription");
}

export function billingCheckout(plan: string): Promise<{ mode: string; url?: string; sessionId?: string; reason?: string; plan: string }> {
  return apiPost("/billing/checkout", { plan });
}

export function billingChangePlan(plan: string): Promise<{ plan: string; mode: string; nextPlan: string | null }> {
  return apiPost("/billing/plan", { plan });
}

export function updateMyProfile(name: string): Promise<{ id: string; email: string; name: string | null }> {
  return apiPatch("/auth/me", { name });
}

export function fetchOrganizationById(organizationId: string): Promise<{ id: string; name: string; slug: string; logo: string | null; plan: string }> {
  return apiGet(`/organizations/${organizationId}`);
}

export function updateOrganization(organizationId: string, body: { name?: string; logo?: string | null }): Promise<{ id: string; name: string; logo: string | null }> {
  return apiPatch(`/organizations/${organizationId}`, body);
}

export function fetchOrganizationMembers(organizationId: string): Promise<OrganizationMemberRecord[]> {
  return apiGet(`/organizations/${organizationId}/members`);
}

export function inviteOrganizationMember(organizationId: string, body: { email: string; roleName: string }): Promise<unknown> {
  return apiPost(`/organizations/${organizationId}/members/invite`, body);
}

export function updateOrganizationMemberRole(organizationId: string, userId: string, roleName: string): Promise<unknown> {
  return apiPatch(`/organizations/${organizationId}/members/${userId}`, { roleName });
}

export function removeOrganizationMember(organizationId: string, userId: string): Promise<void> {
  return apiDelete<void>(`/organizations/${organizationId}/members/${userId}`);
}

export function fetchOrganizationRoles(organizationId: string): Promise<Array<{ id: string; name: string; permissions: Array<{ name: string }> }>> {
  return apiGet(`/organizations/${organizationId}/roles`);
}
