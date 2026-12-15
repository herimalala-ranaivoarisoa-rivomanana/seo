/**
 * Technical & on-page audit rule engine (Module 2) — pure functions.
 * Every draft carries a plain-language explanation, technical proof and a
 * concrete fix, mirroring the Indexability module's UX contract.
 */

export type AuditSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type AuditCategory = "ONPAGE" | "TECHNICAL";

export interface AuditIssueDraft {
  type: string;
  category: AuditCategory;
  severity: AuditSeverity;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact?: string;
  effort?: "LOW" | "MEDIUM" | "HIGH";
}

export const SEVERITY_WEIGHTS: Record<AuditSeverity, number> = {
  CRITICAL: 10,
  HIGH: 5,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0.25,
};

/** Issue types produced by this module (used for idempotent re-runs). */
export const AUDIT_ISSUE_TYPES = [
  "TITLE_MISSING",
  "TITLE_TOO_LONG",
  "TITLE_TOO_SHORT",
  "META_DESCRIPTION_MISSING",
  "META_DESCRIPTION_TOO_LONG",
  "META_DESCRIPTION_TOO_SHORT",
  "H1_MISSING",
  "H1_MULTIPLE",
  "HEADING_HIERARCHY_SKIP",
  "THIN_CONTENT",
  "IMAGE_ALT_MISSING",
  "URL_TOO_LONG",
  "WEAK_INTERNAL_LINKING",
  "HTTP_4XX",
  "HTTP_5XX",
  "REDIRECT_CHAIN",
  "REDIRECT_LOOP",
  "CANONICAL_INVALID",
  "CANONICAL_MISMATCH",
  "UNEXPECTED_NOINDEX",
  "DUPLICATE_CONTENT",
  "PAGINATION_NO_CANONICAL",
  "HTTPS_NOT_ENFORCED",
  "INVALID_ROBOTS_TXT",
  "INVALID_SITEMAP",
  "LOCAL_BUSINESS_SCHEMA_MISSING",
  "LOCAL_BUSINESS_SCHEMA_INCOMPLETE",
] as const;

export const TITLE_MAX_LENGTH = 60;
export const TITLE_MIN_LENGTH = 15;
export const META_DESCRIPTION_MAX_LENGTH = 160;
export const META_DESCRIPTION_MIN_LENGTH = 70;
export const THIN_CONTENT_WORD_THRESHOLD = 200;
export const PROBLEMATIC_URL_MAX_LENGTH = 150;

export interface AuditPageInput {
  pageId: string;
  url: string;
  depth: number;
  statusCode: number | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  headings: Array<{ level: number; text: string }>;
  wordCount: number;
  imagesTotal: number;
  imagesMissingAlt: number;
  canonicalUrl: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  inboundLinks: number;
  /** Pages sharing the same content hash (null hash → 1). */
  hashShareCount: number;
  latestStatusCode?: number | null;
  redirectChain?: unknown;
}

function hasNoindex(value: string | null | undefined): boolean {
  if (!value) return false;
  return value.toLowerCase().split(/[\s,]+/).includes("noindex");
}

function normalizeForCompare(raw: string): string {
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

interface Hop {
  url: string;
  statusCode?: number;
}

function parseChain(value: unknown): Hop[] {
  if (!Array.isArray(value)) return [];
  const hops: Hop[] = [];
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

function isPaginatedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("page")) return true;
    return /\/page\/\d+\/?$/.test(parsed.pathname);
  } catch {
    return /[?&]page=\d+/.test(url) || /\/page\/\d+\/?$/.test(url);
  }
}

/** Evaluates on-page + technical rules for one page. */
export function evaluateAuditPage(input: AuditPageInput): AuditIssueDraft[] {
  const issues: AuditIssueDraft[] = [];
  const push = (draft: AuditIssueDraft) => issues.push(draft);
  const effectiveStatus = input.latestStatusCode ?? input.statusCode;
  const title = input.title?.trim() ?? "";
  const metaDescription = input.metaDescription?.trim() ?? "";

  // ---- On-page: title ------------------------------------------------------
  if (title.length === 0) {
    push({
      type: "TITLE_MISSING",
      category: "ONPAGE",
      severity: "HIGH",
      title: "Missing <title> tag",
      description:
        "This page has no <title>. The title is the main label search engines show for the page and a key ranking signal — without it, Google invents one from the content, usually poorly.",
      technicalProof: { url: input.url },
      solution: "Add a unique, descriptive <title> (ideally 30–60 characters) containing the page's main topic and keywords.",
      impact: "High — weak click-through and diluted relevance.",
      effort: "LOW",
    });
  } else {
    if (title.length > TITLE_MAX_LENGTH) {
      push({
        type: "TITLE_TOO_LONG",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `Title is too long (${title.length} characters)`,
        description: `The <title> has ${title.length} characters; beyond ~${TITLE_MAX_LENGTH} the end is typically truncated in search results, often cutting off the brand or the call to action.`,
        technicalProof: { url: input.url, title, length: title.length },
        solution: "Shorten the title: keep the primary keyword first and the brand last; move modifiers into the meta description.",
        effort: "LOW",
      });
    }
    if (title.length < TITLE_MIN_LENGTH) {
      push({
        type: "TITLE_TOO_SHORT",
        category: "ONPAGE",
        severity: "LOW",
        title: `Title is very short (${title.length} characters)`,
        description: `The <title> (“${title}”) is under ${TITLE_MIN_LENGTH} characters — too little information to describe the page or differentiate it in results.`,
        technicalProof: { url: input.url, title, length: title.length },
        solution: "Expand the title with the page's topic and benefit (e.g. “About”, “Pricing”, or a product name).",
        effort: "LOW",
      });
    }
  }

  // ---- On-page: meta description ------------------------------------------
  if (metaDescription.length === 0) {
    push({
      type: "META_DESCRIPTION_MISSING",
      category: "ONPAGE",
      severity: "HIGH",
      title: "Missing meta description",
      description:
        "This page has no meta description. Search engines will auto-generate the snippet from page text, which rarely matches what you want to advertise — hurting click-through rate.",
      technicalProof: { url: input.url },
      solution: `Write a unique meta description of ~${META_DESCRIPTION_MIN_LENGTH}–${META_DESCRIPTION_MAX_LENGTH} characters summarizing the page and inviting the click (benefit + call to action).`,
      impact: "High — snippet quality directly affects CTR.",
      effort: "LOW",
    });
  } else {
    if (metaDescription.length > META_DESCRIPTION_MAX_LENGTH) {
      push({
        type: "META_DESCRIPTION_TOO_LONG",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `Meta description is too long (${metaDescription.length} characters)`,
        description: `The meta description exceeds ${META_DESCRIPTION_MAX_LENGTH} characters and will likely be truncated in search results.`,
        technicalProof: { url: input.url, metaDescription, length: metaDescription.length },
        solution: "Trim it to ~160 characters, keeping the main benefit and call to action at the front.",
        effort: "LOW",
      });
    }
    if (metaDescription.length < META_DESCRIPTION_MIN_LENGTH) {
      push({
        type: "META_DESCRIPTION_TOO_SHORT",
        category: "ONPAGE",
        severity: "LOW",
        title: `Meta description is very short (${metaDescription.length} characters)`,
        description: `The meta description is under ${META_DESCRIPTION_MIN_LENGTH} characters — too short to explain the page's value in results.`,
        technicalProof: { url: input.url, metaDescription, length: metaDescription.length },
        solution: "Expand it with the page's key benefit and a short call to action.",
        effort: "LOW",
      });
    }
  }

  // ---- On-page: headings ----------------------------------------------------
  const h1Count = input.headings.filter((h) => h.level === 1).length;
  if (!input.h1 || h1Count === 0) {
    push({
      type: "H1_MISSING",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: "Missing <h1> heading",
      description:
        "This page has no <h1>. The H1 is the strongest on-page signal of what the page is about; without it, both users and crawlers lose the page's main topic hierarchy.",
      technicalProof: { url: input.url, headings: input.headings },
      solution: "Add exactly one <h1> containing the page's main topic/keyword, above the H2 sections.",
      effort: "LOW",
    });
  } else if (h1Count > 1) {
    push({
      type: "H1_MULTIPLE",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: `Multiple <h1> headings (${h1Count})`,
      description: `This page declares ${h1Count} top-level <h1> headings. Multiple H1s dilute the topic signal — choose the one true main heading and demote the others to <h2>.`,
      technicalProof: { url: input.url, h1Count, headings: input.headings },
      solution: "Keep a single <h1> for the page's primary topic; convert additional H1s to H2/H3.",
      effort: "LOW",
    });
  }
  for (let i = 1; i < input.headings.length; i += 1) {
    const prev = input.headings[i - 1] as { level: number };
    const curr = input.headings[i] as { level: number };
    if (curr.level > prev.level + 1) {
      push({
        type: "HEADING_HIERARCHY_SKIP",
        category: "ONPAGE",
        severity: "LOW",
        title: `Heading hierarchy skips from H${prev.level} to H${curr.level}`,
        description: `Headings jump from <h${prev.level}> directly to <h${curr.level}>, skipping a level. Well-formed hierarchy (each level nested under its parent) helps crawlers and assistive technologies understand the outline.`,
        technicalProof: { url: input.url, from: prev.level, to: curr.level, headings: input.headings },
        solution: "Insert the missing intermediate heading level or adjust heading levels so the outline descends one step at a time.",
        effort: "LOW",
      });
      break;
    }
  }

  // ---- On-page: content, media, URL, linking ------------------------------
  if (input.wordCount < THIN_CONTENT_WORD_THRESHOLD && input.depth >= 1 && (effectiveStatus === null || effectiveStatus < 400)) {
    push({
      type: "THIN_CONTENT",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: `Thin content (${input.wordCount} words)`,
      description: `This page contains only ${input.wordCount} words of text — below the ~${THIN_CONTENT_WORD_THRESHOLD}-word threshold where a page can satisfy a search intent. Thin pages rarely rank and can drag down site quality signals.`,
      technicalProof: { url: input.url, wordCount: input.wordCount, threshold: THIN_CONTENT_WORD_THRESHOLD },
      solution:
        "Enrich the page with substantive, unique content answering the search intent (definitions, examples, FAQs), or merge it into a stronger page and redirect. Intentional short pages (login, search) can be noindexed instead.",
      impact: "Medium — capped ranking potential for this URL.",
      effort: "MEDIUM",
    });
  }
  if (input.imagesMissingAlt > 0) {
    push({
      type: "IMAGE_ALT_MISSING",
      category: "ONPAGE",
      severity: "LOW",
      title: `${input.imagesMissingAlt} image(s) missing alt text`,
      description: `${input.imagesMissingAlt} of ${input.imagesTotal} images have empty or missing alt attributes. Alt text makes images accessible and helps image search understand them; decorative images should carry alt="" explicitly.`,
      technicalProof: { url: input.url, imagesTotal: input.imagesTotal, imagesMissingAlt: input.imagesMissingAlt },
      solution: "Add descriptive alt text to content images; keep alt=\"\" only for purely decorative ones.",
      effort: "LOW",
    });
  }
  {
    let problematic = input.url.length > PROBLEMATIC_URL_MAX_LENGTH;
    let reason = `URL is ${input.url.length} characters (limit ${PROBLEMATIC_URL_MAX_LENGTH})`;
    if (!problematic) {
      try {
        const path = new URL(input.url).pathname;
        if (path.includes("_")) {
          problematic = true;
          reason = "URL path contains underscores (hyphens are preferred separators)";
        } else if (/[A-Z]/.test(path)) {
          problematic = true;
          reason = "URL path contains uppercase letters (lowercase avoids duplicate-URL confusion)";
        }
      } catch {
        problematic = true;
        reason = "URL path could not be parsed";
      }
    }
    if (problematic) {
      push({
        type: "URL_TOO_LONG",
        category: "ONPAGE",
        severity: "LOW",
        title: "Problematic URL structure",
        description: `${reason}. Clean, short, lowercase hyphenated URLs are easier to share, read and trust — and avoid duplicate indexing of case variants.`,
        technicalProof: { url: input.url, reason },
        solution: "Redirect the old URL (301) to a cleaned lowercase hyphenated version and update internal links/sitemaps accordingly.",
        effort: "MEDIUM",
      });
    }
  }
  if (input.inboundLinks <= 1 && input.depth >= 2) {
    push({
      type: "WEAK_INTERNAL_LINKING",
      category: "ONPAGE",
      severity: "LOW",
      title: `Weak internal linking (${input.inboundLinks} inbound link(s) at depth ${input.depth})`,
      description:
        "This deep page receives almost no internal links, so little authority flows to it and crawlers reach it late. Strong internal linking from relevant parent pages improves both discovery and ranking.",
      technicalProof: { url: input.url, inboundLinks: input.inboundLinks, depth: input.depth },
      solution: "Add contextual links from relevant hub/category pages and check the page is reachable within ~3 clicks from the home page.",
      effort: "LOW",
    });
  }

  // ---- Technical: HTTP status ----------------------------------------------
  if (effectiveStatus !== null && effectiveStatus >= 500) {
    push({
      type: "HTTP_5XX",
      category: "TECHNICAL",
      severity: "CRITICAL",
      title: `Server error HTTP ${effectiveStatus}`,
      description: `The server answers ${effectiveStatus} for this URL. Server errors remove the page from the index and, if widespread, signal site-quality problems to search engines.`,
      technicalProof: { url: input.url, statusCode: effectiveStatus },
      solution: "Check server/application logs for this path, fix the faulty code/config, and re-test. Remove the URL from sitemaps until it returns 200.",
      effort: "MEDIUM",
    });
  } else if (effectiveStatus !== null && effectiveStatus >= 400) {
    push({
      type: "HTTP_4XX",
      category: "TECHNICAL",
      severity: "HIGH",
      title: `Client error HTTP ${effectiveStatus}`,
      description: `This URL returns ${effectiveStatus}. Missing/gone pages should be redirected to the closest equivalent or removed from internal links and sitemaps so crawl budget is not wasted.`,
      technicalProof: { url: input.url, statusCode: effectiveStatus },
      solution: "Restore the resource, or 301-redirect to the nearest equivalent page (410 Gone if intentionally removed); update internal links pointing here.",
      effort: "LOW",
    });
  }

  // ---- Technical: redirects --------------------------------------------------
  const chain = parseChain(input.redirectChain);
  if (chain.length > 1) {
    const seen = new Set<string>();
    let loop = false;
    for (const hop of chain) {
      const key = normalizeForCompare(hop.url);
      if (seen.has(key)) loop = true;
      seen.add(key);
    }
    if (loop) {
      push({
        type: "REDIRECT_LOOP",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Redirect loop detected",
        description: "Following redirects from this URL loops back to a previous hop. Crawlers and browsers abort, so the final content is unreachable.",
        technicalProof: { url: input.url, redirectChain: chain },
        solution: "Remove the redirect rule that points back, keep a single direct 301 to the final URL, then re-test the chain.",
        effort: "MEDIUM",
      });
    } else {
      push({
        type: "REDIRECT_CHAIN",
        category: "TECHNICAL",
        severity: "MEDIUM",
        title: `Redirect chain of ${chain.length} hops`,
        description: `${chain.length} sequential redirects precede the content. Consolidate to a single direct 301 to avoid slowing users and diluting signals.`,
        technicalProof: { url: input.url, redirectChain: chain },
        solution:
          "Replace the chain with one direct 301 from this URL to the final destination, and update internal links/sitemaps to point straight at the final URL.",
        effort: "LOW",
      });
    }
  }

  // ---- Technical: canonical --------------------------------------------------
  const canonical = input.canonicalUrl;
  if (canonical && canonical.trim().length > 0) {
    let canonicalHost: string | null = null;
    let canonicalValid = true;
    try {
      canonicalHost = new URL(canonical).host;
    } catch {
      canonicalValid = false;
    }
    let pageHost = "";
    try {
      pageHost = new URL(input.url).host;
    } catch {
      pageHost = "";
    }
    if (!canonicalValid) {
      push({
        type: "CANONICAL_INVALID",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Canonical URL is invalid",
        description: `The canonical tag points to "${canonical}", which is not a valid absolute URL. Search engines will ignore the broken canonical and may index duplicates.`,
        technicalProof: { url: input.url, canonicalUrl: canonical },
        solution: "Fix the canonical to a fully-qualified absolute URL (scheme + host + path) of the preferred version.",
        effort: "LOW",
      });
    } else if (pageHost && canonicalHost !== pageHost) {
      push({
        type: "CANONICAL_INVALID",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Canonical points to a different host",
        description: `This page (${pageHost}) canonicalizes to ${canonicalHost}. Cross-host canonicals are usually a configuration mistake and send all signals to the other host.`,
        technicalProof: { url: input.url, canonicalUrl: canonical },
        solution: "Verify the canonical generation logic (environment/domain settings); canonicals should normally stay on the same host.",
        effort: "MEDIUM",
      });
    } else if (normalizeForCompare(canonical) !== normalizeForCompare(input.url)) {
      push({
        type: "CANONICAL_MISMATCH",
        category: "TECHNICAL",
        severity: "MEDIUM",
        title: "Canonical differs from this page URL",
        description: `The canonical is ${canonical} while this page is ${input.url}. Search engines will consolidate ranking on the canonical URL; ensure that is intentional and that it returns 200 and is indexable.`,
        technicalProof: { url: input.url, canonicalUrl: canonical },
        solution: "If this page should rank itself, make the canonical self-referencing; otherwise verify the target is the intended indexable version.",
        effort: "LOW",
      });
    }
  }

  // ---- Technical: unexpected noindex, duplicates, pagination ----------------
  if ((hasNoindex(input.metaRobots) || hasNoindex(input.xRobotsTag)) && input.inboundLinks > 0) {
    push({
      type: "UNEXPECTED_NOINDEX",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: "Noindexed page receives internal links",
      description:
        "This page is marked noindex yet other pages link to it. Internal links to excluded pages waste authority and often reveal an accidental noindex on a page that should rank.",
      technicalProof: { url: input.url, metaRobots: input.metaRobots, xRobotsTag: input.xRobotsTag, inboundLinks: input.inboundLinks },
      solution: "Decide intentionally: remove the noindex if the page should rank, or unlink it from templates/navigation if exclusion is intended.",
      effort: "LOW",
    });
  }
  if (input.hashShareCount > 1) {
    push({
      type: "DUPLICATE_CONTENT",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: `Duplicate content: ${input.hashShareCount} pages share identical content`,
      description:
        "Several URLs serve byte-identical content. Search engines pick one version and filter the rest, splitting or wasting ranking signals across duplicates.",
      technicalProof: { url: input.url, pagesSharingContent: input.hashShareCount },
      solution: "Consolidate duplicates with 301 redirects to one URL, or differentiate the content; verify canonicals agree with the chosen primary.",
      effort: "MEDIUM",
    });
  }
  if (isPaginatedUrl(input.url) && (!canonical || canonical.trim().length === 0)) {
    push({
      type: "PAGINATION_NO_CANONICAL",
      category: "TECHNICAL",
      severity: "LOW",
      title: "Paginated page without a canonical",
      description:
        "This looks like a paginated listing page (e.g. ?page=2 or /page/2/) but declares no canonical. Each paginated page should self-canonicalize so parameters don't create competing duplicates.",
      technicalProof: { url: input.url },
      solution: "Add a self-referencing canonical to every paginated page (with its own ?page=N / /page/N/ path) and keep them linked in sequence.",
      effort: "LOW",
    });
  }

  return issues;
}

export interface WebsiteLevelContext {
  websiteUrl: string;
  robotsTxtValid?: boolean | null;
  robotsTxtErrors?: string[];
  sitemapValid?: boolean | null;
  sitemapErrors?: string[];
}

/** Website-wide technical checks (HTTPS, robots.txt, sitemap). */
export function evaluateWebsiteLevel(ctx: WebsiteLevelContext): AuditIssueDraft[] {
  const issues: AuditIssueDraft[] = [];
  let protocol = "";
  try {
    protocol = new URL(ctx.websiteUrl).protocol;
  } catch {
    protocol = "";
  }
  if (protocol === "http:") {
    issues.push({
      type: "HTTPS_NOT_ENFORCED",
      category: "TECHNICAL",
      severity: "HIGH",
      title: "Website does not enforce HTTPS",
      description:
        "Pages are served over plain HTTP. HTTPS is a confirmed ranking signal and required for modern browser features; HTTP versions also duplicate content across schemes.",
      technicalProof: { websiteUrl: ctx.websiteUrl },
      solution: "Install a valid TLS certificate, redirect all HTTP traffic to HTTPS (301), and update internal links, sitemaps and canonicals to the https:// URLs.",
      impact: "High — ranking signal, trust and duplicate-host risk.",
      effort: "MEDIUM",
    });
  }
  if (ctx.robotsTxtValid === false) {
    issues.push({
      type: "INVALID_ROBOTS_TXT",
      category: "TECHNICAL",
      severity: "HIGH",
      title: "robots.txt is invalid or unreachable",
      description: `The crawler could not use a valid robots.txt (${(ctx.robotsTxtErrors ?? []).join("; ") || "parse errors"}). A broken robots.txt can block crawling entirely or expose disallowed paths.`,
      technicalProof: { websiteUrl: ctx.websiteUrl, errors: ctx.robotsTxtErrors ?? [] },
      solution: "Serve a valid robots.txt at /robots.txt (syntactically correct User-agent/Allow/Disallow groups) and ensure it returns HTTP 200.",
      effort: "LOW",
    });
  }
  if (ctx.sitemapValid === false) {
    issues.push({
      type: "INVALID_SITEMAP",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: "Sitemap is invalid or empty",
      description: `No usable sitemap URLs were discovered (${(ctx.sitemapErrors ?? []).join("; ") || "malformed XML"}). A valid sitemap helps search engines discover and prioritize your important pages.`,
      technicalProof: { websiteUrl: ctx.websiteUrl, errors: ctx.sitemapErrors ?? [] },
      solution: "Publish a valid XML sitemap (urlset) at a stable URL, reference it from robots.txt with a Sitemap: line, and keep it updated with canonical, indexable URLs only.",
      effort: "LOW",
    });
  }
  return issues;
}

/** Sub-score (0–100) from issue severities: weighted deductions capped at 60 points. */
export function scoreFromIssues(issues: AuditIssueDraft[]): number {
  const deduction = issues.reduce((sum, issue) => sum + SEVERITY_WEIGHTS[issue.severity], 0);
  return Math.max(0, Math.round(100 - Math.min(deduction, 60)));
}
