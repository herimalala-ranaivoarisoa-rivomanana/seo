import { describe, expect, it } from "vitest";
import {
  evaluatePage,
  hasNoindexDirective,
  normalizeUrl,
  parseRobotsTokens,
  type PageIndexabilityInput,
} from "../../src/indexability/indexability.rules.js";

function basePage(overrides: Partial<PageIndexabilityInput> = {}): PageIndexabilityInput {
  return {
    pageId: "page-1",
    url: "https://example.com/about",
    depth: 1,
    statusCode: 200,
    canonicalUrl: null,
    metaRobots: null,
    xRobotsTag: null,
    inboundLinks: 3,
    ...overrides,
  };
}

describe("parseRobotsTokens / hasNoindexDirective", () => {
  it("splits comma/space separated directives", () => {
    expect(parseRobotsTokens("noindex, nofollow")).toEqual(["noindex", "nofollow"]);
    expect(parseRobotsTokens("INDEX, FOLLOW")).toEqual(["index", "follow"]);
    expect(parseRobotsTokens(null)).toEqual([]);
    expect(parseRobotsTokens(undefined)).toEqual([]);
  });

  it("detects noindex case-insensitively", () => {
    expect(hasNoindexDirective("NoIndex")).toBe(true);
    expect(hasNoindexDirective("index,follow")).toBe(false);
  });
});

describe("normalizeUrl", () => {
  it("strips trailing slash, default ports and fragments; lowercases host", () => {
    expect(normalizeUrl("https://EXAMPLE.com:443/about/")).toBe("https://example.com/about");
    expect(normalizeUrl("http://example.com:80/path#section")).toBe("http://example.com/path");
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com/");
    expect(normalizeUrl("not a url")).toBe("not a url");
  });
});

describe("evaluatePage", () => {
  it("marks a clean page indexable with no issues", () => {
    const evaluation = evaluatePage(basePage());
    expect(evaluation.indexable).toBe(true);
    expect(evaluation.blockedBy).toEqual([]);
    expect(evaluation.issues).toEqual([]);
  });

  it("blocks pages with a meta robots noindex and explains why", () => {
    const evaluation = evaluatePage(basePage({ metaRobots: "noindex, nofollow" }));
    expect(evaluation.indexable).toBe(false);
    expect(evaluation.blockedBy).toContain("meta-robots");
    const issue = evaluation.issues.find((i) => i.type === "NOINDEX_META_ROBOTS");
    expect(issue).toBeDefined();
    expect(issue?.description.length).toBeGreaterThan(40);
    expect(issue?.solution.length).toBeGreaterThan(40);
    expect(issue?.technicalProof.metaRobots).toBe("noindex, nofollow");
  });

  it("blocks pages with an X-Robots-Tag noindex", () => {
    const evaluation = evaluatePage(basePage({ xRobotsTag: "noindex" }));
    expect(evaluation.blockedBy).toContain("x-robots-tag");
    expect(evaluation.issues.some((i) => i.type === "NOINDEX_X_ROBOTS_TAG")).toBe(true);
  });

  it("blocks error-status pages", () => {
    const evaluation = evaluatePage(basePage({ statusCode: 404 }));
    expect(evaluation.indexable).toBe(false);
    expect(evaluation.blockedBy).toContain("http-status");
    expect(evaluation.issues[0]?.type).toBe("NON_INDEXABLE_STATUS");
    expect(evaluation.issues[0]?.severity).toBe("HIGH");
  });

  it("prefers the latest crawl status over the stored page status", () => {
    const evaluation = evaluatePage(
      basePage({ statusCode: 200, latestResult: { statusCode: 500, redirectChain: [] } }),
    );
    expect(evaluation.effectiveStatusCode).toBe(500);
    expect(evaluation.indexable).toBe(false);
  });

  it("flags canonical mismatches but treats trailing-slash twins as self-canonical", () => {
    const mismatch = evaluatePage(basePage({ canonicalUrl: "https://example.com/other" }));
    expect(mismatch.blockedBy).toContain("canonical");
    expect(mismatch.issues.some((i) => i.type === "CANONICAL_MISMATCH")).toBe(true);

    const selfCanonical = evaluatePage(basePage({ canonicalUrl: "https://EXAMPLE.com/about/" }));
    expect(selfCanonical.indexable).toBe(true);
    expect(selfCanonical.issues).toEqual([]);
  });

  it("flags duplicate canonicals shared by several pages", () => {
    const evaluation = evaluatePage(
      basePage({ canonicalUrl: "https://example.com/about", canonicalShareCount: 3 }),
    );
    expect(evaluation.indexable).toBe(false);
    const issue = evaluation.issues.find((i) => i.type === "DUPLICATE_CANONICAL");
    expect(issue?.technicalProof.pagesSharingCanonical).toBe(3);
  });

  it("flags orphan pages below the home page only", () => {
    const orphan = evaluatePage(basePage({ inboundLinks: 0, depth: 2 }));
    expect(orphan.isOrphan).toBe(true);
    expect(orphan.issues.some((i) => i.type === "ORPHAN_PAGE")).toBe(true);

    const home = evaluatePage(basePage({ inboundLinks: 0, depth: 0, url: "https://example.com/" }));
    expect(home.isOrphan).toBe(false);
  });

  it("flags long redirect chains and loops from crawl evidence", () => {
    const chain = evaluatePage(
      basePage({
        latestResult: {
          statusCode: 301,
          redirectChain: [
            { url: "https://example.com/old", statusCode: 301 },
            { url: "https://example.com/mid", statusCode: 301 },
          ],
        },
      }),
    );
    expect(chain.issues.some((i) => i.type === "REDIRECT_CHAIN")).toBe(true);

    const loop = evaluatePage(
      basePage({
        latestResult: {
          statusCode: 301,
          redirectChain: [
            { url: "https://example.com/a", statusCode: 301 },
            { url: "https://example.com/b", statusCode: 301 },
            { url: "https://example.com/a/", statusCode: 301 },
          ],
        },
      }),
    );
    expect(loop.blockedBy).toContain("redirect-loop");
    expect(loop.issues.some((i) => i.type === "REDIRECT_LOOP")).toBe(true);
  });

  it("flags raw-vs-rendered content differences with both hashes as proof", () => {
    const evaluation = evaluatePage(
      basePage({
        rawContentHash: "raw-abc",
        renderedContentHash: "rendered-xyz",
        rawTitle: "Raw title",
        renderedTitle: "Rendered title",
      }),
    );
    const issue = evaluation.issues.find((i) => i.type === "RAW_RENDERED_DIFF");
    expect(issue).toBeDefined();
    expect(issue?.technicalProof.rawContentHash).toBe("raw-abc");
    expect(issue?.description).toContain("Raw title");

    const same = evaluatePage(basePage({ rawContentHash: "same", renderedContentHash: "same" }));
    expect(same.issues.some((i) => i.type === "RAW_RENDERED_DIFF")).toBe(false);
  });
});
