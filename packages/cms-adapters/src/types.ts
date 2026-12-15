/**
 * Shared CMS adapter contract (Phase 4).
 * Adapters use an injectable fetch so unit tests run against mocked APIs;
 * production callers (API approvals, worker sync) use global fetch.
 */

/** Minimal fetch surface adapters rely on (subset of the Fetch API Response). */
export interface CmsFetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type CmsFetchFn = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<CmsFetchResponse>;

export type SleepFn = (ms: number) => Promise<void>;

export const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const defaultFetchFn: CmsFetchFn = async (url, init) => {
  const response = await fetch(url, init);
  return response as unknown as CmsFetchResponse;
};

export type CatalogKindName = "PRODUCT" | "COLLECTION" | "PAGE" | "POST" | "ARTICLE";

/** Normalized catalog entry imported from a CMS (stored as CatalogItem by callers). */
export interface CatalogItemData {
  kind: CatalogKindName;
  externalId: string;
  title: string;
  url?: string;
  handle?: string;
  description?: string;
  seoTitle?: string;
  seoDescription?: string;
  price?: number;
  currency?: string;
  available: boolean;
  imageUrl?: string;
  imageAlt?: string;
  raw: Record<string, unknown>;
}

export interface SeoMetadataFields {
  title?: string;
  description?: string;
}

export interface HealthCheckResult {
  ok: boolean;
  detail: string;
}

/** Common adapter surface used by the API (approvals) and the worker (sync). */
export interface CmsAdapter {
  healthCheck(): Promise<HealthCheckResult>;
  listCatalog(): Promise<CatalogItemData[]>;
  updateSeoMetadata(externalId: string, targetType: string, fields: SeoMetadataFields): Promise<void>;
}

/** HTTP error from a CMS API (status + truncated body for safe surfacing). */
export class CmsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly bodySnippet?: string,
  ) {
    super(message);
    this.name = "CmsApiError";
  }
}

/** Raised on HTTP 429 after bounded retries; carries the Retry-After hint. */
export class RateLimitedError extends CmsApiError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message, 429);
    this.name = "RateLimitedError";
  }
}

/** Parses a Retry-After header (delta-seconds or HTTP-date) into milliseconds. */
export function parseRetryAfterMs(headerValue: string | null, nowMs = Date.now()): number | null {
  if (!headerValue) return null;
  const seconds = Number.parseInt(headerValue, 10);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const dateMs = Date.parse(headerValue);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - nowMs) : null;
}

/**
 * Parses a JSON response, converting 429 (after caller-side retry handling)
 * and other non-2xx statuses into typed errors with truncated bodies.
 */
export async function parseJsonResponse(response: CmsFetchResponse, service: string): Promise<unknown> {
  if (response.status === 429) {
    throw new RateLimitedError(
      `${service} rate limited the request (HTTP 429)`,
      parseRetryAfterMs(response.headers.get("retry-after")),
    );
  }
  if (!response.ok) {
    let snippet = "";
    try {
      snippet = (await response.text()).replace(/\s+/g, " ").slice(0, 300);
    } catch {
      snippet = "";
    }
    throw new CmsApiError(`${service} request failed (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`, response.status, snippet || undefined);
  }
  return response.json();
}

/** Strips HTML tags to plain text (descriptions/excerpts). */
export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Decodes common HTML entities (named subset + numeric decimal/hex). */
export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
