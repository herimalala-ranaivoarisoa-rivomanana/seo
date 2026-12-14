import type { SafeFetcher } from "./fetcher.service.js";

/**
 * XML sitemap discovery/parsing for the crawler.
 * Sources, in order: robots.txt `Sitemap:` declarations, then the
 * conventional `/sitemap.xml`. Sitemap indexes are followed recursively
 * (depth-capped). All fetches go through the SSRF-safe fetcher.
 */

/** Decodes the handful of XML entities that appear in <loc> values. */
export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** Extracts every `<loc>…</loc>` value from sitemap XML (urlset or index). */
export function extractSitemapUrls(xml: string): string[] {
  const urls: string[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)) {
    const value = decodeXmlEntities((match[1] as string).trim());
    if (value.length > 0) urls.push(value);
  }
  return urls;
}

/** True when the document is a `<sitemapindex>` (list of sitemaps). */
export function isSitemapIndex(xml: string): boolean {
  return /<sitemapindex[\s>]/i.test(xml);
}

export interface SitemapDiscoveryResult {
  urls: string[];
  fetchedFrom: string[];
  errors: string[];
  /** XML syntax was sane in at least one fetched sitemap. */
  valid: boolean;
}

/**
 * Discovers and parses sitemaps for a website origin.
 * `valid` is false only when at least one sitemap was fetched and every
 * fetched document was malformed (no locs and not an index) — transient
 * network failures are reported in `errors` without invalidating syntax.
 */
export class SitemapService {
  constructor(
    private readonly fetcher: SafeFetcher,
    private readonly maxUrls = 5_000,
    private readonly maxDepth = 2,
  ) {}

  async discover(websiteUrl: string, robotsSitemaps: string[] = []): Promise<SitemapDiscoveryResult> {
    const origin = new URL(websiteUrl).origin;
    const candidates: string[] = [];
    const seenCandidates = new Set<string>();
    for (const candidate of [...robotsSitemaps, `${origin}/sitemap.xml`]) {
      const normalized = candidate.trim();
      if (normalized.length > 0 && !seenCandidates.has(normalized)) {
        seenCandidates.add(normalized);
        candidates.push(normalized);
      }
    }

    const urls: string[] = [];
    const seenUrls = new Set<string>();
    const fetchedFrom: string[] = [];
    const errors: string[] = [];
    let sawWellFormed = false;

    const collect = async (sitemapUrl: string, depth: number): Promise<void> => {
      if (urls.length >= this.maxUrls) return;
      let result: { statusCode: number; body: string };
      try {
        result = await this.fetcher.fetchText(sitemapUrl);
      } catch (error) {
        errors.push(`Sitemap fetch failed for ${sitemapUrl}: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
      if (result.statusCode >= 400) {
        errors.push(`Sitemap ${sitemapUrl} returned HTTP ${result.statusCode}`);
        return;
      }
      fetchedFrom.push(sitemapUrl);
      const locs = extractSitemapUrls(result.body);
      if (isSitemapIndex(result.body)) {
        sawWellFormed = true;
        if (depth < this.maxDepth) {
          for (const child of locs) {
            await collect(child, depth + 1);
            if (urls.length >= this.maxUrls) return;
          }
        } else {
          errors.push(`Sitemap index nesting exceeded at ${sitemapUrl}`);
        }
        return;
      }
      if (locs.length > 0 || /<urlset[\s>]/i.test(result.body)) {
        sawWellFormed = true;
      }
      for (const loc of locs) {
        if (!seenUrls.has(loc)) {
          seenUrls.add(loc);
          urls.push(loc);
          if (urls.length >= this.maxUrls) return;
        }
      }
    };

    for (const candidate of candidates) {
      await collect(candidate, 0);
      if (urls.length >= this.maxUrls) break;
    }

    return {
      urls,
      fetchedFrom,
      errors,
      valid: fetchedFrom.length === 0 ? true : sawWellFormed,
    };
  }
}
