import {
  GOOGLE_API_TIMEOUT_MS,
  GoogleApiError,
  authHeaders,
  defaultGoogleFetchFn,
  defaultSleep,
  parseGoogleJson,
  withGoogleRetry,
  type GoogleFetchFn,
  type SleepFn,
} from "./types.js";

export interface GscSite {
  siteUrl: string;
  permissionLevel?: string;
}

export interface GscQueryRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscQueryOptions {
  startDate: string;
  endDate: string;
  dimensions: string[];
  rowLimit?: number;
  startRow?: number;
}

export interface GoogleSearchConsoleConfig {
  accessToken: string;
  baseUrl?: string;
  fetchFn?: GoogleFetchFn;
  sleepFn?: SleepFn;
  maxRetries?: number;
}

/**
 * Google Search Console API adapter (searchAnalytics.query).
 * `queryAll` pages with startRow until exhaustion (capped), preserving the
 * dimension order of each row's `keys` array for the caller to zip.
 */
export class GoogleSearchConsoleAdapter {
  private readonly baseUrl: string;
  private readonly fetchFn: GoogleFetchFn;
  private readonly sleepFn: SleepFn;
  private readonly maxRetries: number;

  constructor(private readonly config: GoogleSearchConsoleConfig) {
    this.baseUrl = (config.baseUrl ?? "https://searchconsole.googleapis.com/webmasters/v3").replace(/\/$/, "");
    this.fetchFn = config.fetchFn ?? defaultGoogleFetchFn;
    this.sleepFn = config.sleepFn ?? defaultSleep;
    this.maxRetries = config.maxRetries ?? 2;
  }

  private assertToken(): void {
    if (!this.config.accessToken?.trim()) {
      throw new GoogleApiError("Google Search Console access token is not configured");
    }
  }

  /** Lists verified properties the token can access (connection health check). */
  async listSites(): Promise<GscSite[]> {
    this.assertToken();
    return withGoogleRetry(
      async () => {
        const response = await this.fetchFn(`${this.baseUrl}/sites`, {
          headers: authHeaders(this.config.accessToken),
          signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
        });
        const data = (await parseGoogleJson(response, "Google Search Console")) as {
          siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
        };
        return (data.siteEntry ?? []).map((entry) => ({
          siteUrl: entry.siteUrl ?? "",
          ...(entry.permissionLevel ? { permissionLevel: entry.permissionLevel } : {}),
        }));
      },
      this.sleepFn,
      this.maxRetries,
    );
  }

  /** One searchAnalytics.query page. */
  async query(siteUrl: string, options: GscQueryOptions): Promise<GscQueryRow[]> {
    this.assertToken();
    return withGoogleRetry(
      async () => {
        const response = await this.fetchFn(
          `${this.baseUrl}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
          {
            method: "POST",
            headers: authHeaders(this.config.accessToken),
            body: JSON.stringify({
              startDate: options.startDate,
              endDate: options.endDate,
              dimensions: options.dimensions,
              rowLimit: options.rowLimit ?? 25_000,
              startRow: options.startRow ?? 0,
            }),
            signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
          },
        );
        const data = (await parseGoogleJson(response, "Google Search Console")) as {
          rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }>;
        };
        return (data.rows ?? []).map((row) => ({
          keys: row.keys ?? [],
          clicks: row.clicks ?? 0,
          impressions: row.impressions ?? 0,
          ctr: row.ctr ?? 0,
          position: row.position ?? 0,
        }));
      },
      this.sleepFn,
      this.maxRetries,
    );
  }

  /** All rows for a query, paging by startRow (cap 100k rows). */
  async queryAll(siteUrl: string, options: Omit<GscQueryOptions, "startRow">): Promise<GscQueryRow[]> {
    const rowLimit = options.rowLimit ?? 25_000;
    const all: GscQueryRow[] = [];
    let startRow = 0;
    for (;;) {
      const page = await this.query(siteUrl, { ...options, rowLimit, startRow });
      all.push(...page);
      if (page.length < rowLimit || all.length >= 100_000) break;
      startRow += page.length;
    }
    return all;
  }
}
