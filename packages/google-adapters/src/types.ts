/** Shared Google API adapter plumbing (OAuth, typed errors, injectable fetch). */

export interface GoogleFetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type GoogleFetchFn = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<GoogleFetchResponse>;

export const defaultGoogleFetchFn: GoogleFetchFn = async (url, init) => {
  const response = await fetch(url, init);
  return response as unknown as GoogleFetchResponse;
};

export type SleepFn = (ms: number) => Promise<void>;
export const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const GOOGLE_API_TIMEOUT_MS = 60_000;

export class GoogleApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export class GoogleRateLimitedError extends GoogleApiError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message, 429);
    this.name = "GoogleRateLimitedError";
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

/** Parses a Google JSON response; 429 → typed rate-limit error, other non-2xx → GoogleApiError. */
export async function parseGoogleJson(response: GoogleFetchResponse, service: string): Promise<unknown> {
  if (response.status === 429) {
    throw new GoogleRateLimitedError(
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
    throw new GoogleApiError(`${service} request failed (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`, response.status);
  }
  return response.json();
}

/** Shared scoped-retry helper: retries GoogleRateLimitedError with Retry-After backoff. */
export async function withGoogleRetry<T>(
  operation: () => Promise<T>,
  sleepFn: SleepFn,
  maxRetries = 2,
): Promise<T> {
  let lastError: GoogleRateLimitedError | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof GoogleRateLimitedError) {
        lastError = error;
        if (attempt < maxRetries) {
          await sleepFn(Math.min(error.retryAfterMs ?? 1_000, 60_000));
          continue;
        }
      }
      throw error;
    }
  }
  throw lastError ?? new GoogleApiError("Google request failed");
}

export function authHeaders(accessToken: string): Record<string, string> {
  return {
    authorization: `Bearer ${accessToken}`,
    "content-type": "application/json",
  };
}
