import { describe, expect, it } from "vitest";
import {
  evaluateAuditPage,
  evaluateWebsiteLevel,
  scoreFromIssues,
  type AuditPageInput,
} from "../../src/technical-seo/audit-rules.js";

function basePage(overrides: Partial<AuditPageInput> = {}): AuditPageInput {
  return {
    pageId: "p1",
    url: "https://example.com/about",
    depth: 1,
    statusCode: 200,
    title: "About Our Company Team And Mission",
    metaDescription:
      "Learn about our company, our mission and the team behind the products thousands of customers rely on every day.",
    h1: "About Us",
    headings: [
      { level: 1, text: "About Us" },
      { level: 2, text: "Our Story" },
    ],
    wordCount: 450,
    imagesTotal: 2,
    imagesMissingAlt: 0,
    canonicalUrl: "https://example.com/about",
    metaRobots: null,
    xRobotsTag: null,
    inboundLinks: 4,
    hashShareCount: 1,
    redirectChain: [],
    ...overrides,
  };
}

describe("on-page rules", () => {
  it("passes a clean page with no issues", () => {
    expect(evaluateAuditPage(basePage())).toEqual([]);
  });

  it("flags missing title and meta description", () => {
    const issues = evaluateAuditPage(basePage({ title: null, metaDescription: null }));
    expect(issues.map((i) => i.type)).toContain("TITLE_MISSING");
    expect(issues.map((i) => i.type)).toContain("META_DESCRIPTION_MISSING");
  });

  it("flags too-long title/meta and too-short variants", () => {
    const long = evaluateAuditPage(
      basePage({ title: "x".repeat(80), metaDescription: "y".repeat(200) }),
    );
    expect(long.map((i) => i.type)).toContain("TITLE_TOO_LONG");
    expect(long.map((i) => i.type)).toContain("META_DESCRIPTION_TOO_LONG");

    const short = evaluateAuditPage(basePage({ title: "Hi", metaDescription: "Short." }));
    expect(short.map((i) => i.type)).toContain("TITLE_TOO_SHORT");
    expect(short.map((i) => i.type)).toContain("META_DESCRIPTION_TOO_SHORT");
  });

  it("flags missing/multiple H1 and hierarchy skips", () => {
    const missing = evaluateAuditPage(basePage({ h1: null, headings: [{ level: 2, text: "Sub" }] }));
    expect(missing.map((i) => i.type)).toContain("H1_MISSING");

    const multiple = evaluateAuditPage(
      basePage({
        headings: [
          { level: 1, text: "One" },
          { level: 1, text: "Two" },
          { level: 3, text: "Deep" },
        ],
      }),
    );
    expect(multiple.map((i) => i.type)).toContain("H1_MULTIPLE");
    expect(multiple.map((i) => i.type)).toContain("HEADING_HIERARCHY_SKIP");
  });

  it("flags thin content, missing alt text, problematic URLs and weak linking", () => {
    const issues = evaluateAuditPage(
      basePage({
        wordCount: 40,
        imagesTotal: 5,
        imagesMissingAlt: 2,
        url: "https://example.com/Some_Blog_Post_About_Things",
        inboundLinks: 1,
        depth: 3,
      }),
    );
    const types = issues.map((i) => i.type);
    expect(types).toContain("THIN_CONTENT");
    expect(types).toContain("IMAGE_ALT_MISSING");
    expect(types).toContain("URL_TOO_LONG");
    expect(types).toContain("WEAK_INTERNAL_LINKING");
    const thin = issues.find((i) => i.type === "THIN_CONTENT");
    expect(thin?.technicalProof.wordCount).toBe(40);
  });
});

describe("technical rules", () => {
  it("separates 4xx (HIGH) from 5xx (CRITICAL)", () => {
    const four = evaluateAuditPage(basePage({ statusCode: 404 }));
    expect(four.find((i) => i.type === "HTTP_4XX")?.severity).toBe("HIGH");
    const five = evaluateAuditPage(basePage({ statusCode: 503 }));
    expect(five.find((i) => i.type === "HTTP_5XX")?.severity).toBe("CRITICAL");
  });

  it("flags redirect chains and loops", () => {
    const chain = evaluateAuditPage(
      basePage({
        redirectChain: [
          { url: "https://example.com/about", statusCode: 301 },
          { url: "https://example.com/team", statusCode: 301 },
        ],
      }),
    );
    expect(chain.map((i) => i.type)).toContain("REDIRECT_CHAIN");

    const loop = evaluateAuditPage(
      basePage({
        redirectChain: [
          { url: "https://example.com/about", statusCode: 301 },
          { url: "https://example.com/team", statusCode: 301 },
          { url: "https://example.com/about/", statusCode: 301 },
        ],
      }),
    );
    expect(loop.map((i) => i.type)).toContain("REDIRECT_LOOP");
  });

  it("flags invalid (foreign-host) and mismatched canonicals", () => {
    const foreign = evaluateAuditPage(basePage({ canonicalUrl: "https://other.example.com/about" }));
    expect(foreign.map((i) => i.type)).toContain("CANONICAL_INVALID");

    const mismatch = evaluateAuditPage(basePage({ canonicalUrl: "https://example.com/team" }));
    expect(mismatch.map((i) => i.type)).toContain("CANONICAL_MISMATCH");
  });

  it("flags noindex on internally linked pages as unexpected", () => {
    const issues = evaluateAuditPage(basePage({ metaRobots: "noindex", inboundLinks: 3 }));
    expect(issues.map((i) => i.type)).toContain("UNEXPECTED_NOINDEX");
    const noLinks = evaluateAuditPage(basePage({ metaRobots: "noindex", inboundLinks: 0, depth: 0 }));
    expect(noLinks.map((i) => i.type)).not.toContain("UNEXPECTED_NOINDEX");
  });

  it("flags duplicate content groups and pagination without canonical", () => {
    const dup = evaluateAuditPage(basePage({ hashShareCount: 4 }));
    expect(dup.find((i) => i.type === "DUPLICATE_CONTENT")?.technicalProof.pagesSharingContent).toBe(4);

    const paginated = evaluateAuditPage(
      basePage({ url: "https://example.com/blog?page=2", canonicalUrl: null, depth: 2 }),
    );
    expect(paginated.map((i) => i.type)).toContain("PAGINATION_NO_CANONICAL");
  });
});

describe("website-level rules and scoring", () => {
  it("flags HTTP websites and invalid robots/sitemap", () => {
    const issues = evaluateWebsiteLevel({
      websiteUrl: "http://example.com",
      robotsTxtValid: false,
      robotsTxtErrors: ["bad line"],
      sitemapValid: false,
      sitemapErrors: ["404"],
    });
    expect(issues.map((i) => i.type)).toEqual(["HTTPS_NOT_ENFORCED", "INVALID_ROBOTS_TXT", "INVALID_SITEMAP"]);
  });

  it("scores 100 with no issues and deducts by severity (capped)", () => {
    expect(scoreFromIssues([])).toBe(100);
    const issues = evaluateAuditPage(basePage({ title: null, metaDescription: null, statusCode: 404 }));
    const score = scoreFromIssues(issues);
    expect(score).toBeLessThan(100);
    expect(score).toBeGreaterThanOrEqual(40); // deduction capped at 60
  });
});
