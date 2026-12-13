/**
 * Indexability rule engine (Module 1) — pure functions, no I/O.
 *
 * Evaluates whether a crawled page can be indexed and explains every
 * detected problem in plain language (`description`), with raw technical
 * evidence (`technicalProof`) and a step-by-step fix (`solution`) so the
 * UI can guide non-specialist users (SPEC.md §1/§5 Module 1).
 */

export type IssueSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type IssueEffort = "LOW" | "MEDIUM" | "HIGH";

export const INDEXABILITY_ISSUE_TYPES = [
  "NON_INDEXABLE_STATUS",
  "NOINDEX_META_ROBOTS",
  "NOINDEX_X_ROBOTS_TAG",
  "CANONICAL_MISMATCH",
  "DUPLICATE_CANONICAL",
  "ORPHAN_PAGE",
  "REDIRECT_CHAIN",
  "REDIRECT_LOOP",
  "RAW_RENDERED_DIFF",
] as const;
export type IndexabilityIssueType = (typeof INDEXABILITY_ISSUE_TYPES)[number];

/** A single detected problem, ready to persist as a `SeoIssue` row. */
export interface SeoIssueDraft {
  type: IndexabilityIssueType;
  category: "TECHNICAL";
  severity: IssueSeverity;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact?: string;
  effort?: IssueEffort;
}

/** Latest crawl evidence for a page (from CrawlResult), if any. */
export interface LatestCrawlEvidence {
  statusCode: number;
  finalUrl?: string | null;
  redirectChain?: unknown;
}

export interface PageIndexabilityInput {
  pageId: string;
  url: string;
  canonicalUrl?: string | null;
  depth: number;
  statusCode?: number | null;
  metaRobots?: string | null;
  xRobotsTag?: string | null;
  inboundLinks: number;
  /** How many pages of this website share the same (normalized) canonical. */
  canonicalShareCount?: number;
  rawContentHash?: string | null;
  renderedContentHash?: string | null;
  rawTitle?: string | null;
  renderedTitle?: string | null;
  latestResult?: LatestCrawlEvidence | null;
}

export interface PageIndexabilityEvaluation {
  pageId: string;
  url: string;
  depth: number;
  effectiveStatusCode: number | null;
  indexable: boolean;
  blockedBy: string[];
  canonicalUrl: string | null;
  isOrphan: boolean;
  inboundLinks: number;
  issues: SeoIssueDraft[];
}

/** Splits a robots directive value into lowercase tokens (`noindex, nofollow` → `["noindex","nofollow"]`). */
export function parseRobotsTokens(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** True when a robots directive (`meta robots` content or `X-Robots-Tag`) contains `noindex`. */
export function hasNoindexDirective(value: string | null | undefined): boolean {
  return parseRobotsTokens(value).includes("noindex");
}

/**
 * Normalizes a URL for comparison: lowercase scheme/host, drop default
 * ports and fragment, strip the trailing slash (except root `/`).
 * Returns the trimmed input when parsing fails.
 */
export function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const port = url.port;
    const isDefaultPort =
      (url.protocol === "http:" && port === "80") || (url.protocol === "https:" && port === "443");
    const host = isDefaultPort ? url.hostname : `${url.hostname}${port ? `:${port}` : ""}`;
    let path = url.pathname;
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    return `${url.protocol}//${host.toLowerCase()}${path}${url.search}`;
  } catch {
    return raw.trim();
  }
}

interface RedirectHop {
  url: string;
  statusCode?: number;
}

function parseRedirectChain(value: unknown): RedirectHop[] {
  if (!Array.isArray(value)) return [];
  const hops: RedirectHop[] = [];
  for (const entry of value) {
    if (entry !== null && typeof entry === "object" && "url" in entry) {
      const record = entry as { url?: unknown; statusCode?: unknown };
      if (typeof record.url === "string" && record.url.length > 0) {
        hops.push({
          url: record.url,
          ...(typeof record.statusCode === "number" ? { statusCode: record.statusCode } : {}),
        });
      }
    }
  }
  return hops;
}

/**
 * Evaluates one page. Rules, in order: HTTP status → meta robots →
 * X-Robots-Tag → canonical → duplicate canonical → orphan → redirect
 * chain/loop → raw vs rendered content difference.
 */
export function evaluatePage(input: PageIndexabilityInput): PageIndexabilityEvaluation {
  const issues: SeoIssueDraft[] = [];
  const blockedBy: string[] = [];
  const effectiveStatusCode = input.latestResult?.statusCode ?? input.statusCode ?? null;

  // 1) HTTP status: error responses are not indexable.
  if (effectiveStatusCode !== null && effectiveStatusCode >= 400) {
    blockedBy.push("http-status");
    issues.push({
      type: "NON_INDEXABLE_STATUS",
      category: "TECHNICAL",
      severity: effectiveStatusCode >= 500 ? "CRITICAL" : "HIGH",
      title: `Page returns HTTP ${effectiveStatusCode} and cannot be indexed`,
      description: `When Googlebot requests this URL, the server answers ${effectiveStatusCode}. Error responses are dropped from the index: this page cannot appear in search results while it returns an error.`,
      technicalProof: { url: input.url, statusCode: effectiveStatusCode },
      solution:
        "1) If the page should exist, fix the server error or restore the missing resource. 2) If the page was removed intentionally, return 410 Gone (or a 301 to the closest equivalent page) and update internal links pointing to it. 3) Check that no canonical or sitemap still references this URL.",
      impact: "High — the URL is excluded from search results and wastes crawl budget.",
      effort: "LOW",
    });
  }

  // 2) Meta robots noindex.
  if (hasNoindexDirective(input.metaRobots)) {
    blockedBy.push("meta-robots");
    issues.push({
      type: "NOINDEX_META_ROBOTS",
      category: "TECHNICAL",
      severity: "HIGH",
      title: "Page is blocked from indexing by its meta robots tag",
      description: `This page contains <meta name="robots" content="${input.metaRobots}">. The noindex directive explicitly tells search engines not to index it, so it cannot rank — even if other pages link to it.`,
      technicalProof: { url: input.url, metaRobots: input.metaRobots },
      solution:
        "If this page should appear in search results, remove the noindex directive (keep index,follow or delete the tag). If the exclusion is intentional (login, admin, thank-you pages), no action is needed — but make sure the page is not linked from navigation or sitemaps meant for indexable content.",
      impact: "High — the page is invisible to search engines by design.",
      effort: "LOW",
    });
  }

  // 3) X-Robots-Tag noindex (HTTP header).
  if (hasNoindexDirective(input.xRobotsTag)) {
    blockedBy.push("x-robots-tag");
    issues.push({
      type: "NOINDEX_X_ROBOTS_TAG",
      category: "TECHNICAL",
      severity: "HIGH",
      title: "Page is blocked from indexing by the X-Robots-Tag header",
      description: `The server sends an X-Robots-Tag: ${input.xRobotsTag} header with this response. Like the meta tag, noindex instructs search engines to keep this page out of their index.`,
      technicalProof: { url: input.url, xRobotsTag: input.xRobotsTag },
      solution:
        "Remove or adjust the X-Robots-Tag header on the server (web server config, CMS security plugin, or CDN rule) if this page should be indexed. Check for the header on PDFs and other non-HTML assets too — the same rule applies there.",
      impact: "High — the page is invisible to search engines by design.",
      effort: "MEDIUM",
    });
  }

  // 4) Canonical points to a different URL.
  const canonical = input.canonicalUrl ?? null;
  const canonicalMismatch =
    canonical !== null && canonical.trim().length > 0 && normalizeUrl(canonical) !== normalizeUrl(input.url);
  if (canonical && canonicalMismatch) {
    blockedBy.push("canonical");
    issues.push({
      type: "CANONICAL_MISMATCH",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: "This page canonicalizes to a different URL",
      description: `The canonical tag on this page points to ${canonical} instead of itself. Search engines will treat that other URL as the main version and will not index this address separately, even if it is reachable and linked.`,
      technicalProof: { url: input.url, canonicalUrl: canonical },
      solution:
        "If this page should rank on its own URL, make the canonical self-referencing (equal to this page's URL, with the preferred scheme/host). If the duplication is intentional (parameter variants, print versions), keep the canonical but verify the target URL is indexable and returns 200.",
      impact: "Medium — potential duplicate-content dilution and lost ranking signals.",
      effort: "LOW",
    });
  }

  // 5) Several pages share the same canonical (in addition to any mismatch above).
  const shareCount = input.canonicalShareCount ?? 1;
  if (canonical && shareCount > 1) {
    if (!blockedBy.includes("canonical")) blockedBy.push("canonical");
    issues.push({
      type: "DUPLICATE_CANONICAL",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: "Several pages declare the same canonical URL",
      description: `${shareCount} pages of this website declare the same canonical (${canonical}). Search engines can only keep one as the indexed version; the others are treated as duplicates and filtered out, whatever their own content quality.`,
      technicalProof: { url: input.url, canonicalUrl: canonical, pagesSharingCanonical: shareCount },
      solution:
        "Audit the pages sharing this canonical: keep a self-referencing canonical on the one page that should rank, and either fix the others to point to themselves (if they are distinct content) or 301-redirect them to the canonical target (if they are true duplicates).",
      impact: "Medium — ranking signals are consolidated on one URL; the others cannot rank.",
      effort: "MEDIUM",
    });
  }

  // 6) Orphan page: discovered but never linked internally.
  const isOrphan = input.inboundLinks === 0 && input.depth > 0;
  if (isOrphan) {
    issues.push({
      type: "ORPHAN_PAGE",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: "Orphan page: no internal link points to this URL",
      description:
        "This page was discovered (for example via a sitemap) but no other page on the website links to it. Internal links are how search engines discover pages and pass authority; an orphan page is found late, ranked weakly, and may be dropped from the index over time.",
      technicalProof: { url: input.url, depth: input.depth, inboundLinks: input.inboundLinks },
      solution:
        "Add contextual internal links to this page from relevant parent/topic pages. If the page should not exist, remove it from the sitemap and delete or redirect it. Re-check the crawl tree after linking to confirm the page is now reachable within a few clicks from the home page.",
      impact: "Medium — weak discovery and authority; the page may never be indexed.",
      effort: "LOW",
    });
  }

  // 7) Redirect chain / loop.
  const chain = parseRedirectChain(input.latestResult?.redirectChain);
  if (chain.length > 0) {
    const seen = new Set<string>();
    let loopHop: string | undefined;
    for (const hop of chain) {
      const key = normalizeUrl(hop.url);
      if (seen.has(key)) {
        loopHop = hop.url;
        break;
      }
      seen.add(key);
    }
    if (loopHop) {
      blockedBy.push("redirect-loop");
      issues.push({
        type: "REDIRECT_LOOP",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Redirect loop detected on this URL",
        description: `Following redirects from this URL eventually loops back to ${loopHop}. Browsers and crawlers abort after a few hops, so the final content is never reached and the page cannot be indexed.`,
        technicalProof: { url: input.url, redirectChain: chain },
        solution:
          "Inspect the redirect rules (web server, CDN, CMS redirects) for this path: remove the rule that sends the URL back to a previous hop, keep a single direct 301 to the final URL, then hard-refresh and re-test the whole chain.",
        impact: "High — the URL is unreachable for crawlers and users alike.",
        effort: "MEDIUM",
      });
    } else if (chain.length > 1) {
      issues.push({
        type: "REDIRECT_CHAIN",
        category: "TECHNICAL",
        severity: "MEDIUM",
        title: `Long redirect chain (${chain.length} hops) before reaching content`,
        description: `Reaching this page requires ${chain.length} sequential redirects. Each hop slows the user experience, dilutes ranking signals, and risks crawlers giving up before the final URL. Search engines recommend at most one redirect hop.`,
        technicalProof: { url: input.url, redirectChain: chain },
        solution:
          "Replace the chain with a single direct 301 from this URL to the final destination. Update internal links and the sitemap to point straight at the final URL so neither users nor crawlers pay the extra hops.",
        impact: "Medium — slower loads and diluted link equity across hops.",
        effort: "LOW",
      });
    }
  }

  // 8) Raw HTML vs rendered DOM difference.
  if (
    input.rawContentHash &&
    input.renderedContentHash &&
    input.rawContentHash !== input.renderedContentHash
  ) {
    issues.push({
      type: "RAW_RENDERED_DIFF",
      category: "TECHNICAL",
      severity: "LOW",
      title: "Content differs between raw HTML and JavaScript-rendered DOM",
      description:
        "The HTML delivered by the server is not the same as the page after JavaScript execution (different content hash" +
        (input.rawTitle && input.renderedTitle && input.rawTitle !== input.renderedTitle
          ? `, and the <title> changes from “${input.rawTitle}” to “${input.renderedTitle}”`
          : "") +
        "). Search engines render pages, but other crawlers, link checkers and social previews often only see the raw HTML — important content must not depend solely on client-side rendering.",
      technicalProof: {
        url: input.url,
        rawContentHash: input.rawContentHash,
        renderedContentHash: input.renderedContentHash,
        rawTitle: input.rawTitle ?? null,
        renderedTitle: input.renderedTitle ?? null,
      },
      solution:
        "Server-render (SSR/SSG) the critical content — headings, text, product data, structured data — so it exists in the raw HTML. Keep JavaScript for enhancement only, and verify with a “view source” check that titles and main content are present without executing scripts.",
      impact: "Low to medium — content may be invisible to non-rendering crawlers and tools.",
      effort: "MEDIUM",
    });
  }

  return {
    pageId: input.pageId,
    url: input.url,
    depth: input.depth,
    effectiveStatusCode,
    indexable: blockedBy.length === 0,
    blockedBy,
    canonicalUrl: canonical,
    isOrphan,
    inboundLinks: input.inboundLinks,
    issues,
  };
}
