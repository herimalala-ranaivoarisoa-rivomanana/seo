/**
 * Multi-provider AI search adapter contract (Phase 5, GEO).
 * Every adapter here is a *web-grounded* generative search surface that
 * returns citations — raw LLM completions without web grounding are
 * deliberately NOT supported. Adapters use injectable fetch (tests mock
 * provider responses; production uses authorized APIs only — never scraping).
 */

export type AiProviderId = "PERPLEXITY" | "GEMINI" | "OPENROUTER" | "OPENAI_CHAT";

export interface ProviderCredentials {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

export interface AiCitation {
  url: string;
  title?: string | undefined;
  snippet?: string | undefined;
  position?: number | undefined;
}

export interface AiSearchResult {
  provider: AiProviderId;
  model: string;
  responseText: string;
  citations: AiCitation[];
  /** Always true for supported adapters (web-grounded with citations). */
  grounded: true;
  usage?: { inputTokens?: number | undefined; outputTokens?: number | undefined };
}

/** Minimal fetch surface (subset of Fetch API Response). */
export interface AiFetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type AiFetchFn = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<AiFetchResponse>;

export const defaultAiFetchFn: AiFetchFn = async (url, init) => {
  const response = await fetch(url, init);
  return response as unknown as AiFetchResponse;
};

export interface AiSearchProvider {
  readonly id: AiProviderId;
  readonly displayName: string;
  readonly grounded: true;
  readonly defaultModel: string;
  isConfigured(): boolean;
  search(prompt: string): Promise<AiSearchResult>;
}

export class AiSearchApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AiSearchApiError";
  }
}

export class AiSearchRateLimitedError extends AiSearchApiError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message, 429);
    this.name = "AiSearchRateLimitedError";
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
 * Parses a provider JSON response; 429 → typed rate-limit error, other
 * non-2xx → AiSearchApiError with a truncated body snippet.
 */
export async function parseProviderJson(response: AiFetchResponse, service: string): Promise<unknown> {
  if (response.status === 429) {
    throw new AiSearchRateLimitedError(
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
    throw new AiSearchApiError(`${service} request failed (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`, response.status);
  }
  return response.json();
}

function assertConfigured(provider: string, apiKey: string): void {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new AiSearchApiError(`${provider} API key is not configured — connect the provider before running visibility checks`);
  }
}

const TIMEOUT_MS = 60_000;

/** Case-insensitive header read helper tolerant of plain-object test doubles. */
export function headerValue(headers: AiFetchResponse["headers"], name: string): string | null {
  try {
    return headers.get(name);
  } catch {
    return null;
  }
}

export { assertConfigured, TIMEOUT_MS as AI_SEARCH_TIMEOUT_MS };
