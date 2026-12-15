import { describe, expect, it } from "vitest";
import {
  GA4_SCOPES,
  GoogleAnalyticsAdapter,
  GoogleOAuthClient,
  GoogleRateLimitedError,
  GoogleSearchConsoleAdapter,
  type GoogleFetchFn,
} from "../src/index.js";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const normalized = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => normalized.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe("GoogleOAuthClient", () => {
  it("builds authorize URLs and exchanges codes", async () => {
    const client = new GoogleOAuthClient({
      clientId: "cid",
      clientSecret: "csecret",
      redirectUri: "https://app.example.com/callback",
      fetchFn: async (url, init) => {
        expect(url).toBe("https://oauth2.googleapis.com/token");
        expect(init?.body).toContain("grant_type=authorization_code");
        expect(init?.body).toContain("code=abc123");
        return jsonResponse(200, { access_token: "tok-1", refresh_token: "ref-1", expires_in: 3600, scope: "scope" });
      },
    });
    const url = client.buildAuthorizeUrl(GA4_SCOPES, "state-1");
    expect(url).toContain("https://accounts.google.com/o/oauth2/v2/auth?");
    expect(url).toContain("access_type=offline");
    expect(url).toContain(encodeURIComponent(GA4_SCOPES[0] as string));

    const tokens = await client.exchangeCode("abc123");
    expect(tokens.accessToken).toBe("tok-1");
    expect(tokens.refreshToken).toBe("ref-1");
    expect(new Date(tokens.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("refreshes access tokens", async () => {
    const client = new GoogleOAuthClient({
      clientId: "cid",
      clientSecret: "csecret",
      fetchFn: async (_url, init) => {
        expect(init?.body).toContain("grant_type=refresh_token");
        expect(init?.body).toContain("refresh_token=ref-1");
        return jsonResponse(200, { access_token: "tok-2", expires_in: 3600 });
      },
    });
    const tokens = await client.refreshAccessToken("ref-1");
    expect(tokens.accessToken).toBe("tok-2");
    expect(tokens.refreshToken).toBeUndefined();
  });

  it("reports unconfigured without client credentials", () => {
    const client = new GoogleOAuthClient({ clientId: "", clientSecret: "" });
    expect(client.isConfigured()).toBe(false);
    expect(() => client.buildAuthorizeUrl(GA4_SCOPES)).toThrow("not configured");
  });
});

describe("GoogleSearchConsoleAdapter", () => {
  it("pages searchAnalytics rows with startRow cursors", async () => {
    const seenStartRows: Array<number | undefined> = [];
    const fetchFn: GoogleFetchFn = async (url, init) => {
      if (url.endsWith("/sites")) return jsonResponse(200, { siteEntry: [{ siteUrl: "https://ex.com/", permissionLevel: "siteOwner" }] });
      const body = JSON.parse(init?.body ?? "{}") as { startRow?: number; rowLimit?: number; dimensions?: string[] };
      seenStartRows.push(body.startRow);
      const startRow = body.startRow ?? 0;
      if (startRow === 0) {
        return jsonResponse(200, {
          rows: [
            { keys: ["2026-12-01", "seo tools", "mobile", "usa"], clicks: 10, impressions: 200, ctr: 0.05, position: 4.2 },
            { keys: ["2026-12-01", "seo audit", "desktop", "usa"], clicks: 3, impressions: 50, ctr: 0.06, position: 8.4 },
          ],
        });
      }
      return jsonResponse(200, {
        rows: [{ keys: ["2026-12-02", "seo tools", "mobile", "usa"], clicks: 5, impressions: 100, ctr: 0.05, position: 3.9 }],
      });
    };
    const adapter = new GoogleSearchConsoleAdapter({ accessToken: "tok", fetchFn, sleepFn: async () => undefined });
    expect(await adapter.listSites()).toEqual([{ siteUrl: "https://ex.com/", permissionLevel: "siteOwner" }]);

    const rows = await adapter.queryAll("https://ex.com/", {
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      dimensions: ["date", "query", "device", "country"],
      rowLimit: 2,
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ clicks: 10, impressions: 200, position: 4.2 });
    expect(rows[0]?.keys).toEqual(["2026-12-01", "seo tools", "mobile", "usa"]);
    expect(seenStartRows).toEqual([0, 2]);
  });

  it("retries 429 with Retry-After then succeeds", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const fetchFn: GoogleFetchFn = async () => {
      attempts += 1;
      if (attempts === 1) return jsonResponse(429, {}, { "retry-after": "2" });
      return jsonResponse(200, { siteEntry: [] });
    };
    const adapter = new GoogleSearchConsoleAdapter({ accessToken: "t", fetchFn, sleepFn: async (ms) => { sleeps.push(ms); } });
    await expect(adapter.listSites()).resolves.toEqual([]);
    expect(sleeps).toEqual([2000]);
  });

  it("surfaces persistent 429 as typed rate-limit error", async () => {
    const adapter = new GoogleSearchConsoleAdapter({ accessToken: "t", fetchFn: async () => jsonResponse(429, {}, { "retry-after": "1" }), sleepFn: async () => undefined, maxRetries: 0 });
    await expect(adapter.listSites()).rejects.toBeInstanceOf(GoogleRateLimitedError);
  });
});

describe("GoogleAnalyticsAdapter", () => {
  it("runs organic-filtered reports and zips dimension/metric values", async () => {
    let capturedBody: Record<string, unknown> = {};
    const fetchFn: GoogleFetchFn = async (url, init) => {
      if (url.endsWith("/properties")) {
        return jsonResponse(200, { properties: [{ name: "properties/123", displayName: "Example" }] });
      }
      capturedBody = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
      return jsonResponse(200, {
        rows: [
          {
            dimensionValues: [{ value: "20261201" }, { value: "/pricing" }],
            metricValues: [{ value: "42" }, { value: "7" }, { value: "199.50" }],
          },
        ],
      });
    };
    const adapter = new GoogleAnalyticsAdapter({ accessToken: "tok", fetchFn, sleepFn: async () => undefined });
    expect(await adapter.listProperties()).toEqual([{ name: "properties/123", displayName: "Example" }]);

    const rows = await adapter.runReport("123", {
      startDate: "2026-12-01",
      endDate: "2026-12-01",
      dimensions: ["date", "landingPage"],
      metrics: ["sessions", "conversions", "totalRevenue"],
    });
    expect(rows[0]?.dimensions).toEqual({ date: "20261201", landingPage: "/pricing" });
    expect(rows[0]?.metrics).toEqual({ sessions: "42", conversions: "7", totalRevenue: "199.50" });
    expect(JSON.stringify(capturedBody)).toContain("Organic Search");
    expect(capturedBody["dimensions"]).toEqual([{ name: "date" }, { name: "landingPage" }]);
  });
});
