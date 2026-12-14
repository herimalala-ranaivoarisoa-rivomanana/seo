import { SsrfBlockedError, SsrfProtectionService } from "./ssrf-protection.service.js";

/**
 * SSRF-safe HTTP fetcher used by the crawler for pages, robots.txt and
 * sitemaps. Every request — including each redirect hop — passes
 * `SsrfProtectionService.assertUrlAllowed`. Redirects are followed manually
 * (max 5) so chains can be recorded and malicious targets refused.
 * Optional JS rendering is delegated to an injected renderer
 * (Playwright); without one, `renderJs` requests fall back to raw HTML
 * and flag `rendered: false` honestly.
 */

export interface RedirectHop {
  url: string;
  statusCode: number;
}

export interface FetchResult {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number;
  headers: Record<string, string>;
  contentType: string | null;
  body: string;
  redirectChain: RedirectHop[];
  responseTimeMs: number;
  truncated: boolean;
  rendered: boolean;
}

/** Minimal fetch surface (injectable for tests). */
export type FetchFn = (url: string, init: { redirect: "manual"; signal: AbortSignal; headers: Record<string, string> }) => Promise<{
  status: number;
  headers: { get(name: string): string | null; entries?: () => Iterable<[string, string]> };
  text(): Promise<string>;
}>;

/** JavaScript rendering backend (Playwright in production). */
export interface PageRenderer {
  render(url: string): Promise<{ html: string; finalUrl: string; statusCode: number }>;
}

export interface SafeFetcherOptions {
  ssrf?: SsrfProtectionService;
  fetchFn?: FetchFn;
  renderer?: PageRenderer | null;
  maxRedirects?: number;
  timeoutMs?: number;
  maxBodyChars?: number;
  userAgent?: string;
}

export const CRAWLER_USER_AGENT = "SeoIntelligenceBot/1.0 (+https://seo-intelligence.local/crawler)";

export class SafeFetcher {
  private readonly ssrf: SsrfProtectionService;
  private readonly fetchFn: FetchFn;
  private readonly renderer: PageRenderer | null;
  private readonly maxRedirects: number;
  private readonly timeoutMs: number;
  private readonly maxBodyChars: number;
  private readonly userAgent: string;

  constructor(options: SafeFetcherOptions = {}) {
    this.ssrf = options.ssrf ?? new SsrfProtectionService();
    this.fetchFn = (options.fetchFn ?? ((url, init) => fetch(url, init) as Promise<ReturnType<FetchFn> extends Promise<infer R> ? R : never>)) as FetchFn;
    this.renderer = options.renderer ?? null;
    this.maxRedirects = options.maxRedirects ?? 5;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxBodyChars = options.maxBodyChars ?? 2_000_000;
    this.userAgent = options.userAgent ?? CRAWLER_USER_AGENT;
  }

  /** Fetches a URL following at most `maxRedirects` validated hops. */
  async fetchPage(rawUrl: string, options: { renderJs?: boolean } = {}): Promise<FetchResult> {
    const requestedUrl = rawUrl;
    let current = await this.ssrf.assertUrlAllowed(rawUrl);

    if (options.renderJs && this.renderer) {
      const started = Date.now();
      const rendered = await this.renderer.render(current.toString());
      const finalUrl = await this.ssrf.assertUrlAllowed(rendered.finalUrl);
      const body = rendered.html.slice(0, this.maxBodyChars);
      return {
        requestedUrl,
        finalUrl: finalUrl.toString(),
        statusCode: rendered.statusCode,
        headers: {},
        contentType: "text/html",
        body,
        redirectChain: [],
        responseTimeMs: Date.now() - started,
        truncated: rendered.html.length > this.maxBodyChars,
        rendered: true,
      };
    }

    const redirectChain: RedirectHop[] = [];
    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const started = Date.now();
      let response: Awaited<ReturnType<FetchFn>>;
      try {
        response = await this.fetchFn(current.toString(), {
          redirect: "manual",
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: { "user-agent": this.userAgent, accept: "text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.5" },
        });
      } catch (error) {
        throw new Error(`Fetch failed for ${current.toString()}: ${error instanceof Error ? error.message : String(error)}`);
      }
      const responseTimeMs = Date.now() - started;

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          return this.toResult(requestedUrl, current.toString(), response, "", redirectChain, responseTimeMs, false);
        }
        if (hop === this.maxRedirects) {
          throw new Error(`Too many redirects (>${this.maxRedirects}) starting at ${requestedUrl}`);
        }
        redirectChain.push({ url: current.toString(), statusCode: response.status });
        const next = this.ssrf.resolveRedirect(current.toString(), location);
        // SSRF gate on every hop — malicious redirect targets are refused here.
        current = await this.ssrf.assertUrlAllowed(next);
        continue;
      }

      const text = await response.text();
      const truncated = text.length > this.maxBodyChars;
      return this.toResult(
        requestedUrl,
        current.toString(),
        response,
        truncated ? text.slice(0, this.maxBodyChars) : text,
        redirectChain,
        responseTimeMs,
        truncated,
      );
    }
    throw new SsrfBlockedError(`Too many redirects starting at ${requestedUrl}`);
  }

  /** Plain-text fetch (robots.txt / sitemaps) through the same SSRF gate. */
  async fetchText(url: string): Promise<{ statusCode: number; body: string; finalUrl: string }> {
    const result = await this.fetchPage(url);
    return { statusCode: result.statusCode, body: result.body, finalUrl: result.finalUrl };
  }

  private toResult(
    requestedUrl: string,
    finalUrl: string,
    response: Awaited<ReturnType<FetchFn>>,
    body: string,
    redirectChain: RedirectHop[],
    responseTimeMs: number,
    truncated: boolean,
  ): FetchResult {
    const headers: Record<string, string> = {};
    const entriesFn = (response.headers as { entries?: () => Iterable<[string, string]> }).entries;
    if (typeof entriesFn === "function") {
      for (const [key, value] of entriesFn.call(response.headers)) headers[key.toLowerCase()] = value;
    }
    return {
      requestedUrl,
      finalUrl,
      statusCode: response.status,
      headers,
      contentType: response.headers.get("content-type"),
      body,
      redirectChain,
      responseTimeMs,
      truncated,
      rendered: false,
    };
  }
}
