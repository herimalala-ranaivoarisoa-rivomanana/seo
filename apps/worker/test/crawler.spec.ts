import { describe, expect, it } from "vitest";
import {
  SsrfBlockedError,
  SsrfProtectionService,
  isPrivateOrReservedIp,
} from "../src/crawler/ssrf-protection.service.js";
import { isPathAllowed, parseRobotsTxt, getCrawlDelayMs } from "../src/crawler/robots-txt.service.js";
import { extractSitemapUrls, isSitemapIndex } from "../src/crawler/sitemap.service.js";
import { SafeFetcher } from "../src/crawler/fetcher.service.js";
import { parseHtml } from "../src/crawler/html-parser.service.js";
import { normalizeDedupeKey } from "../src/crawler/crawler.service.js";

describe("isPrivateOrReservedIp", () => {
  it("blocks RFC1918, loopback, link-local and metadata addresses", () => {
    for (const ip of [
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.20",
      "127.0.0.1",
      "127.5.0.9",
      "169.254.169.254",
      "0.0.0.0",
      "100.64.0.1",
      "198.51.100.7",
      "224.0.0.1",
      "::1",
      "fe80::1",
      "fd00::1",
      "fc12:3456::1",
      "::ffff:10.0.0.1",
      "::ffff:127.0.0.1",
      "2001:db8::1",
      "not-an-ip",
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });

  it("allows public addresses (including 172.32 just outside RFC1918)", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });
});

describe("SsrfProtectionService", () => {
  const publicResolver = async () => ["93.184.216.34"];
  const privateResolver = async () => ["10.1.2.3"];
  const metadataResolver = async () => ["169.254.169.254"];

  it("blocks localhost hostnames without resolving", async () => {
    const ssrf = new SsrfProtectionService(publicResolver);
    await expect(ssrf.assertUrlAllowed("http://localhost:3000/admin")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("http://app.localhost/")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("http://printer.local/")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("blocks non-http schemes and invalid URLs", async () => {
    const ssrf = new SsrfProtectionService(publicResolver);
    await expect(ssrf.assertUrlAllowed("ftp://example.com/file")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("file:///etc/passwd")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("::::")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("blocks hostnames resolving to private or metadata IPs (DNS rebinding simulation)", async () => {
    await expect(
      new SsrfProtectionService(privateResolver).assertUrlAllowed("https://rebind.example.com/"),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(
      new SsrfProtectionService(metadataResolver).assertUrlAllowed("http://metadata.example.com/latest/meta-data/"),
    ).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("blocks literal private IPs and allows literal public IPs + public DNS", async () => {
    const ssrf = new SsrfProtectionService(publicResolver);
    await expect(ssrf.assertUrlAllowed("http://192.168.0.1/router")).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(ssrf.assertUrlAllowed("http://169.254.169.254/latest/meta-data/")).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    await expect(ssrf.assertUrlAllowed("https://8.8.8.8/")).resolves.toBeInstanceOf(URL);
    await expect(ssrf.assertUrlAllowed("https://example.com/page")).resolves.toBeInstanceOf(URL);
  });

  it("refuses hosts whose DNS fails (fail closed)", async () => {
    const failing = new SsrfProtectionService(async () => {
      throw new Error("ENOTFOUND");
    });
    await expect(failing.assertUrlAllowed("https://missing.example.com/")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("resolves relative redirect locations against the current URL", () => {
    const ssrf = new SsrfProtectionService(publicResolver);
    expect(ssrf.resolveRedirect("https://example.com/a/b", "/c")).toBe("https://example.com/c");
    expect(ssrf.resolveRedirect("https://example.com/a/b", "https://other.example/x")).toBe(
      "https://other.example/x",
    );
  });
});

describe("SafeFetcher redirect SSRF", () => {
  it("blocks a redirect hop to the cloud metadata endpoint", async () => {
    const ssrf = new SsrfProtectionService(async () => ["93.184.216.34"]);
    const fetcher = new SafeFetcher({
      ssrf,
      fetchFn: async (url) => {
        if (url === "https://example.com/start") {
          return {
            status: 302,
            headers: { get: (name: string) => (name.toLowerCase() === "location" ? "http://169.254.169.254/latest/meta-data/" : null) },
            text: async () => "",
          };
        }
        throw new Error(`unexpected fetch ${url}`);
      },
    });
    await expect(fetcher.fetchPage("https://example.com/start")).rejects.toBeInstanceOf(SsrfBlockedError);
  });

  it("follows a safe same-host redirect and records the chain", async () => {
    const ssrf = new SsrfProtectionService(async () => ["93.184.216.34"]);
    const fetcher = new SafeFetcher({
      ssrf,
      fetchFn: async (url) => {
        if (url === "https://example.com/old") {
          return {
            status: 301,
            headers: { get: (name: string) => (name.toLowerCase() === "location" ? "/new" : null) },
            text: async () => "",
          };
        }
        return {
          status: 200,
          headers: {
            get: (name: string) => (name.toLowerCase() === "content-type" ? "text/html" : null),
            entries: () => [["content-type", "text/html"]][Symbol.iterator](),
          },
          text: async () => "<html><body>hello</body></html>",
        };
      },
    });
    const result = await fetcher.fetchPage("https://example.com/old");
    expect(result.statusCode).toBe(200);
    expect(result.finalUrl).toBe("https://example.com/new");
    expect(result.redirectChain).toEqual([{ url: "https://example.com/old", statusCode: 301 }]);
  });
});

describe("robots.txt", () => {
  const robots = parseRobotsTxt(`
# comment
User-agent: *
Disallow: /admin
Disallow: /private/
Allow: /private/public
Crawl-delay: 2

User-agent: SeoIntelligenceBot
Disallow: /bot-only

Sitemap: https://example.com/sitemap.xml
`);

  it("parses groups, rules, sitemaps and crawl-delay", () => {
    expect(robots.valid).toBe(true);
    expect(robots.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
    expect(getCrawlDelayMs(robots)).toBeUndefined(); // delay declared on * group only
    const star = robots.groups.find((g) => g.agents.includes("*"));
    expect(star?.crawlDelayMs).toBe(2000);
    expect(getCrawlDelayMs(robots, "OtherBot")).toBe(2000);
  });

  it("applies longest-match and agent-specific groups", () => {
    expect(isPathAllowed("/admin/panel", robots, "OtherBot")).toBe(false);
    expect(isPathAllowed("/private/public/page", robots, "OtherBot")).toBe(true); // longer Allow wins
    expect(isPathAllowed("/private/secret", robots, "OtherBot")).toBe(false);
    expect(isPathAllowed("/bot-only/x", robots, "SeoIntelligenceBot")).toBe(false); // exact group wins
    expect(isPathAllowed("/bot-only/x", robots, "OtherBot")).toBe(true); // not in * group
    expect(isPathAllowed("/anything", robots, "SeoIntelligenceBot")).toBe(true);
  });

  it("flags malformed lines as invalid", () => {
    const parsed = parseRobotsTxt("User-agent: *\nthis line has no colon\nDisallow: /x");
    expect(parsed.valid).toBe(false);
    expect(parsed.errors).toHaveLength(1);
  });
});

describe("sitemap parsing", () => {
  it("extracts locs and decodes entities", () => {
    const xml = `<urlset><url><loc>https://ex.com/a?x=1&amp;y=2</loc></url><url><loc> https://ex.com/b </loc></url></urlset>`;
    expect(extractSitemapUrls(xml)).toEqual(["https://ex.com/a?x=1&y=2", "https://ex.com/b"]);
    expect(isSitemapIndex(xml)).toBe(false);
  });

  it("detects sitemap indexes", () => {
    expect(isSitemapIndex(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></sitemapindex>`)).toBe(true);
  });
});

describe("parseHtml", () => {
  const html = `
    <html><head>
      <title>Example Page Title</title>
      <meta name="description" content="A description here">
      <meta name="robots" content="index,follow">
      <link rel="canonical" href="/canonical-path">
      <script type="application/ld+json">{"@type":"Product","name":"Widget","offers":{"@type":"Offer","price":"9.99","priceCurrency":"USD"}}</script>
      <script type="application/ld+json">{broken json</script>
    </head><body>
      <h1>Main Heading</h1><h2>Section</h2>
      <p>Some body text with enough words to count properly here today now.</p>
      <a href="/internal">Internal link</a>
      <a href="https://other.example.org/external">External</a>
      <a href="mailto:x@example.com">Mail</a>
      <img src="/a.jpg" alt="A widget">
      <img src="/b.jpg">
      <div itemscope itemtype="https://schema.org/Article"><span itemprop="headline">Article Headline</span></div>
    </body></html>`;

  it("extracts SEO meta, headings, links and images", () => {
    const { page } = parseHtml(html, "https://example.com/page");
    expect(page.title).toBe("Example Page Title");
    expect(page.metaDescription).toBe("A description here");
    expect(page.metaRobots).toBe("index,follow");
    expect(page.h1).toBe("Main Heading");
    expect(page.headings).toEqual([
      { level: 1, text: "Main Heading" },
      { level: 2, text: "Section" },
    ]);
    expect(page.canonicalUrl).toBe("https://example.com/canonical-path");
    expect(page.internalLinks).toEqual([{ href: "https://example.com/internal", anchorText: "Internal link" }]);
    expect(page.externalLinks).toHaveLength(1);
    expect(page.imagesTotal).toBe(2);
    expect(page.imagesMissingAlt).toBe(1);
    expect(page.wordCount).toBeGreaterThan(5);
  });

  it("extracts JSON-LD + Microdata and records invalid JSON-LD", () => {
    const { structured } = parseHtml(html, "https://example.com/page");
    const product = structured.schemas.find((s) => s["@type"] === "Product");
    expect(product?.__source).toBe("json-ld");
    expect(product?.name).toBe("Widget");
    const article = structured.schemas.find((s) => s["@type"] === "Article");
    expect(article?.__source).toBe("microdata");
    expect(article?.headline).toBe("Article Headline");
    expect(structured.invalidSchemas).toHaveLength(1);
    expect(structured.invalidSchemas[0]?.source).toBe("json-ld");
  });
});

describe("normalizeDedupeKey", () => {
  it("merges trailing-slash, case, default-port and fragment variants", () => {
    expect(normalizeDedupeKey("https://EXAMPLE.com:443/Path/")).toBe("https://example.com/Path");
    expect(normalizeDedupeKey("https://example.com/a#section")).toBe(normalizeDedupeKey("https://example.com/a"));
    expect(normalizeDedupeKey("https://example.com/?b=2&a=1")).toBe(normalizeDedupeKey("https://example.com/?a=1&b=2"));
  });
});
