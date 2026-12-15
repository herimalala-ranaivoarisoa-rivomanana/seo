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

export interface Ga4Property {
  /** Resource name, e.g. `properties/123456789`. */
  name: string;
  displayName?: string;
}

export interface Ga4ReportRow {
  dimensions: Record<string, string>;
  metrics: Record<string, string>;
}

export interface Ga4ReportOptions {
  startDate: string;
  endDate: string;
  dimensions: string[];
  metrics: string[];
  /** Restrict to the Organic Search channel (SEO attribution). */
  organicOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface GoogleAnalyticsConfig {
  accessToken: string;
  baseUrl?: string;
  fetchFn?: GoogleFetchFn;
  sleepFn?: SleepFn;
  maxRetries?: number;
}

/**
 * Google Analytics 4 Data API adapter.
 * `runReport` zips dimensionValues/metricsValues back into named records;
 * `organicOnly` adds the sessionDefaultChannelGroup = "Organic Search"
 * filter so stored metrics always represent SEO organic performance.
 */
export class GoogleAnalyticsAdapter {
  private readonly baseUrl: string;
  private readonly fetchFn: GoogleFetchFn;
  private readonly sleepFn: SleepFn;
  private readonly maxRetries: number;

  constructor(private readonly config: GoogleAnalyticsConfig) {
    this.baseUrl = (config.baseUrl ?? "https://analyticsdata.googleapis.com/v1beta").replace(/\/$/, "");
    this.fetchFn = config.fetchFn ?? defaultGoogleFetchFn;
    this.sleepFn = config.sleepFn ?? defaultSleep;
    this.maxRetries = config.maxRetries ?? 2;
  }

  private assertToken(): void {
    if (!this.config.accessToken?.trim()) {
      throw new GoogleApiError("Google Analytics access token is not configured");
    }
  }

  /** Lists GA4 properties visible to the token (connection health check). */
  async listProperties(): Promise<Ga4Property[]> {
    this.assertToken();
    return withGoogleRetry(
      async () => {
        const response = await this.fetchFn(`${this.baseUrl}/properties`, {
          headers: authHeaders(this.config.accessToken),
          signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
        });
        const data = (await parseGoogleJson(response, "Google Analytics")) as {
          properties?: Array<{ name?: string; displayName?: string }>;
        };
        return (data.properties ?? []).map((p) => ({
          name: p.name ?? "",
          ...(p.displayName ? { displayName: p.displayName } : {}),
        }));
      },
      this.sleepFn,
      this.maxRetries,
    );
  }

  /** Runs a Data API report and returns zipped dimension/metric records. */
  async runReport(propertyId: string, options: Ga4ReportOptions): Promise<Ga4ReportRow[]> {
    this.assertToken();
    const property = propertyId.startsWith("properties/") ? propertyId : `properties/${propertyId}`;
    const body: Record<string, unknown> = {
      dateRanges: [{ startDate: options.startDate, endDate: options.endDate }],
      dimensions: options.dimensions.map((name) => ({ name })),
      metrics: options.metrics.map((name) => ({ name })),
      limit: options.limit ?? 100_000,
      ...(options.offset ? { offset: options.offset } : {}),
    };
    if (options.organicOnly !== false) {
      body["dimensionFilter"] = {
        filter: {
          fieldName: "sessionDefaultChannelGroup",
          stringFilter: { matchType: "EXACT", value: "Organic Search" },
        },
      };
    }
    return withGoogleRetry(
      async () => {
        const response = await this.fetchFn(`${this.baseUrl}/${property}:runReport`, {
          method: "POST",
          headers: authHeaders(this.config.accessToken),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
        });
        const data = (await parseGoogleJson(response, "Google Analytics")) as {
          rows?: Array<{
            dimensionValues?: Array<{ value?: string }>;
            metricValues?: Array<{ value?: string }>;
          }>;
        };
        return (data.rows ?? []).map((row) => {
          const dimensions: Record<string, string> = {};
          options.dimensions.forEach((name, index) => {
            dimensions[name] = row.dimensionValues?.[index]?.value ?? "";
          });
          const metrics: Record<string, string> = {};
          options.metrics.forEach((name, index) => {
            metrics[name] = row.metricValues?.[index]?.value ?? "";
          });
          return { dimensions, metrics };
        });
      },
      this.sleepFn,
      this.maxRetries,
    );
  }
}
