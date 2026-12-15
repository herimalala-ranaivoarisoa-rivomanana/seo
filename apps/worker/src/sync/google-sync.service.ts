import { z } from "zod";
import type { Logger } from "pino";
import { decryptText, encryptText } from "@seo/crypto";
import {
  GoogleAnalyticsAdapter,
  GoogleOAuthClient,
  GoogleRateLimitedError,
  GoogleSearchConsoleAdapter,
} from "@seo/google-adapters";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";

/**
 * Google sync processors (Module 5): GSC + GA4 incremental synchronization.
 * - Credentials AES-256-GCM decrypted in-process only (ADR-009); access
 *   tokens auto-refresh via stored refresh tokens and the rotated payload
 *   is re-encrypted before returning.
 * - Idempotent upserts by natural keys — re-running a window (BullMQ
 *   retry/backfill overlap) never duplicates rows.
 * - 429 quota errors propagate as RateLimitedError for BullMQ backoff
 *   retries; other failures mark the integration ERROR with the reason.
 */

export const googleSyncJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  integrationId: z.string().min(1),
  websiteId: z.string().min(1),
  backfill: z.boolean().optional(),
  days: z.number().int().min(1).max(365).optional(),
  idempotencyKey: z.string().min(1),
});
export type GoogleSyncJobData = z.infer<typeof googleSyncJobSchema>;

export interface GoogleSyncDeps {
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
}

interface StoredGooglePayload {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  siteUrl?: string;
  propertyId?: string;
  apiBaseUrl?: string;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDate(d);
}

function chunkRanges(startDate: string, endDate: string, chunkDays = 28): Array<{ start: string; end: string }> {
  const ranges: Array<{ start: string; end: string }> = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    const chunkEnd = addDays(cursor, chunkDays - 1);
    ranges.push({ start: cursor, end: chunkEnd < endDate ? chunkEnd : endDate });
    cursor = addDays(chunkEnd, 1);
  }
  return ranges;
}

function resolveWindow(config: Record<string, unknown>, backfill: boolean | undefined, days: number | undefined): { start: string; end: string } {
  const yesterday = new Date();
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const end = formatDate(yesterday);
  const lastSyncDate = typeof config["lastSyncDate"] === "string" ? (config["lastSyncDate"] as string) : null;
  if (!backfill && lastSyncDate) {
    const start = addDays(lastSyncDate, 1);
    return start > end ? { start: end, end } : { start, end };
  }
  const totalDays = backfill ? (days ?? 90) : 28;
  return { start: addDays(end, -(totalDays - 1)), end };
}

export class GoogleSyncService {
  constructor(
    private readonly logger: Logger,
    private readonly deps: GoogleSyncDeps = {},
  ) {}

  private clients() {
    return (
      this.deps.prismaFactory?.() ??
      (() => {
        const base = createBasePrismaClient();
        return { base, tenant: createTenantPrismaClient(createBasePrismaClient()) };
      })()
    );
  }

  /** Returns a fresh access token payload, refreshing + re-encrypting when expired. */
  private async ensureAccessToken(
    tenant: TenantPrismaClient,
    integration: { id: string; credentials: Array<{ id: string; encryptedData: string; iv: string; authTag: string }> },
  ): Promise<StoredGooglePayload> {
    const credential = integration.credentials[0];
    if (!credential) throw new Error(`Integration ${integration.id} has no stored credential`);
    const masterKey = process.env.ENCRYPTION_MASTER_KEY;
    if (!masterKey) throw new Error("ENCRYPTION_MASTER_KEY is not configured in the worker");
    const payload = JSON.parse(
      decryptText({ cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag }, masterKey),
    ) as StoredGooglePayload;

    const expiresMs = payload.expiresAt ? Date.parse(payload.expiresAt) : NaN;
    if (payload.accessToken && Number.isFinite(expiresMs) && expiresMs > Date.now() + 60_000) {
      return payload;
    }
    if (!payload.refreshToken) {
      if (payload.accessToken) return payload; // non-expiring/manual token: use as-is
      throw new Error("Stored credential has no access or refresh token — reconnect the integration");
    }
    const oauth = new GoogleOAuthClient({
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    });
    const refreshed = await oauth.refreshAccessToken(payload.refreshToken);
    const next: StoredGooglePayload = {
      ...payload,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken ?? payload.refreshToken,
      expiresAt: refreshed.expiresAt,
    };
    const encrypted = encryptText(JSON.stringify(next), masterKey);
    await tenant.apiCredential.update({
      where: { id: credential.id },
      data: { encryptedData: encrypted.cipherText, iv: encrypted.iv, authTag: encrypted.authTag },
    });
    return next;
  }

  private async loadIntegration(tenant: TenantPrismaClient, integrationId: string) {
    const integration = await tenant.integration.findFirst({
      where: { id: integrationId },
      include: { credentials: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!integration) throw new Error(`Integration ${integrationId} not found`);
    return integration;
  }

  private async markError(tenant: TenantPrismaClient, integrationId: string, message: string): Promise<void> {
    await tenant.integration
      .update({ where: { id: integrationId }, data: { status: "ERROR", lastError: message } })
      .catch(() => undefined);
    // Module 7 trigger: organization broadcast on sync failure.
    const integration = await tenant.integration
      .findFirst({ where: { id: integrationId }, select: { organizationId: true, type: true, name: true } })
      .catch(() => null);
    if (integration) {
      await tenant.notification
        .create({
          data: {
            organizationId: integration.organizationId,
            type: "INTEGRATION_SYNC_FAILED",
            title: "Integration sync failed",
            message: `${integration.name} (${integration.type}) sync failed: ${message}`,
            data: { integrationId, integrationType: integration.type },
          },
        })
        .catch(() => undefined);
    }
  }

  private async markSynced(
    tenant: TenantPrismaClient,
    integration: { id: string; config: unknown },
    endDate: string,
  ): Promise<void> {
    const config = { ...((integration.config ?? {}) as Record<string, unknown>), lastSyncDate: endDate };
    await tenant.integration.update({
      where: { id: integration.id },
      data: { status: "CONNECTED", lastSyncAt: new Date(), lastError: null, config },
    });
  }

  /** Executes one GSC sync job over the resolved window. */
  async runGscSync(rawData: unknown): Promise<Record<string, unknown>> {
    const job = googleSyncJobSchema.parse(rawData);
    const log = this.logger.child({ integrationId: job.integrationId, organizationId: job.organizationId, sync: "gsc" });
    const clients = this.clients();
    try {
      return await runWithTenant(
        { organizationId: job.organizationId, actorId: job.actorId ?? null },
        async () => {
          const tenant = clients.tenant;
          const integration = await this.loadIntegration(tenant, job.integrationId);
          const config = (integration.config ?? {}) as Record<string, unknown>;
          const payload = await this.ensureAccessToken(tenant, integration);
          const siteUrl = payload.siteUrl ?? (typeof config["siteUrl"] === "string" ? (config["siteUrl"] as string) : null);
          if (!siteUrl) throw new Error("GSC integration has no siteUrl configured — reconnect with a property URL");

          const adapter = new GoogleSearchConsoleAdapter({
            accessToken: payload.accessToken,
            ...(payload.apiBaseUrl ? { baseUrl: payload.apiBaseUrl } : {}),
          });
          const { start, end } = resolveWindow(config, job.backfill, job.days);
          let performanceRows = 0;
          let queryRows = 0;
          let pageRows = 0;

          for (const range of chunkRanges(start, end)) {
            const perfRows = await adapter.queryAll(siteUrl, {
              startDate: range.start,
              endDate: range.end,
              dimensions: ["date", "device", "country", "searchType"],
            });
            for (const row of perfRows) {
              const date = new Date(`${row.keys[0]}T00:00:00.000Z`);
              const device = (row.keys[1] ?? "DESKTOP").toUpperCase();
              const country = row.keys[2] ?? "USA";
              const searchType = (row.keys[3] ?? "WEB").toUpperCase();
              const existing = await tenant.searchPerformance.findFirst({
                where: { websiteId: job.websiteId, pageId: null, date, country, device: device as never, searchType: searchType as never },
                select: { id: true },
              });
              const data = { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position };
              if (existing) {
                await tenant.searchPerformance.update({ where: { id: existing.id }, data });
              } else {
                await tenant.searchPerformance.create({
                  data: {
                    organizationId: job.organizationId,
                    websiteId: job.websiteId,
                    date,
                    country,
                    device: device as never,
                    searchType: searchType as never,
                    ...data,
                  },
                });
              }
              performanceRows += 1;
            }

            const queryData = await adapter.queryAll(siteUrl, {
              startDate: range.start,
              endDate: range.end,
              dimensions: ["query", "date", "device", "country"],
            });
            for (const row of queryData) {
              const date = new Date(`${row.keys[1]}T00:00:00.000Z`);
              const existing = await tenant.searchQuery.findFirst({
                where: {
                  websiteId: job.websiteId,
                  query: row.keys[0] ?? "",
                  date,
                  country: row.keys[3] ?? "USA",
                  device: (row.keys[2] ?? "DESKTOP").toUpperCase() as never,
                },
                select: { id: true },
              });
              const data = { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position };
              if (existing) {
                await tenant.searchQuery.update({ where: { id: existing.id }, data });
              } else {
                await tenant.searchQuery.create({
                  data: {
                    organizationId: job.organizationId,
                    websiteId: job.websiteId,
                    query: row.keys[0] ?? "",
                    date,
                    country: row.keys[3] ?? "USA",
                    device: (row.keys[2] ?? "DESKTOP").toUpperCase() as never,
                    ...data,
                  },
                });
              }
              queryRows += 1;
            }

            const pageData = await adapter.queryAll(siteUrl, {
              startDate: range.start,
              endDate: range.end,
              dimensions: ["page", "date", "device", "country"],
            });
            for (const row of pageData) {
              const date = new Date(`${row.keys[1]}T00:00:00.000Z`);
              const pageUrl = row.keys[0] ?? "";
              const existing = await tenant.searchPage.findFirst({
                where: {
                  websiteId: job.websiteId,
                  pageUrl,
                  date,
                  country: row.keys[3] ?? "USA",
                  device: (row.keys[2] ?? "DESKTOP").toUpperCase() as never,
                },
                select: { id: true },
              });
              const data = { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position };
              if (existing) {
                await tenant.searchPage.update({ where: { id: existing.id }, data });
              } else {
                await tenant.searchPage.create({
                  data: {
                    organizationId: job.organizationId,
                    websiteId: job.websiteId,
                    pageUrl,
                    date,
                    country: row.keys[3] ?? "USA",
                    device: (row.keys[2] ?? "DESKTOP").toUpperCase() as never,
                    ...data,
                  },
                });
              }
              pageRows += 1;
            }
          }

          await this.markSynced(tenant, integration, end);
          log.info({ performanceRows, queryRows, pageRows, start, end }, "gsc sync completed");
          return { integrationId: integration.id, status: "CONNECTED", start, end, performanceRows, queryRows, pageRows };
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await runWithTenant({ organizationId: job.organizationId, actorId: job.actorId ?? null }, async () =>
        this.markError(clients.tenant, job.integrationId, message),
      ).catch(() => undefined);
      log.error({ err: message }, "gsc sync failed");
      if (error instanceof GoogleRateLimitedError) throw error;
      return { integrationId: job.integrationId, status: "ERROR", error: message };
    } finally {
      await clients.tenant.$disconnect().catch(() => undefined);
      await clients.base.$disconnect().catch(() => undefined);
    }
  }

  /** Executes one GA4 sync job (organic channel only). */
  async runGa4Sync(rawData: unknown): Promise<Record<string, unknown>> {
    const job = googleSyncJobSchema.parse(rawData);
    const log = this.logger.child({ integrationId: job.integrationId, organizationId: job.organizationId, sync: "ga4" });
    const clients = this.clients();
    try {
      return await runWithTenant(
        { organizationId: job.organizationId, actorId: job.actorId ?? null },
        async () => {
          const tenant = clients.tenant;
          const integration = await this.loadIntegration(tenant, job.integrationId);
          const config = (integration.config ?? {}) as Record<string, unknown>;
          const payload = await this.ensureAccessToken(tenant, integration);
          const propertyId = payload.propertyId ?? (typeof config["propertyId"] === "string" ? (config["propertyId"] as string) : null);
          if (!propertyId) throw new Error("GA4 integration has no propertyId configured — reconnect with a property ID");

          const adapter = new GoogleAnalyticsAdapter({
            accessToken: payload.accessToken,
            ...(payload.apiBaseUrl ? { baseUrl: payload.apiBaseUrl } : {}),
          });
          const { start, end } = resolveWindow(config, job.backfill, job.days);
          let dailyRows = 0;
          let landingRows = 0;

          for (const range of chunkRanges(start, end)) {
            const daily = await adapter.runReport(propertyId, {
              startDate: range.start,
              endDate: range.end,
              dimensions: ["date"],
              metrics: ["sessions", "totalUsers", "newUsers", "engagedSessions", "engagementRate", "conversions", "totalRevenue"],
              organicOnly: true,
            });
            for (const row of daily) {
              const rawDate = row.dimensions["date"] ?? "";
              const date = new Date(`${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}T00:00:00.000Z`);
              const data = {
                sessions: Number.parseInt(row.metrics["sessions"] ?? "0", 10) || 0,
                users: Number.parseInt(row.metrics["totalUsers"] ?? "0", 10) || 0,
                newUsers: Number.parseInt(row.metrics["newUsers"] ?? "0", 10) || 0,
                engagedSessions: Number.parseInt(row.metrics["engagedSessions"] ?? "0", 10) || 0,
                engagementRate: Number.parseFloat(row.metrics["engagementRate"] ?? "0") || 0,
                conversions: Number.parseFloat(row.metrics["conversions"] ?? "0") || 0,
                totalRevenue: Number.parseFloat(row.metrics["totalRevenue"] ?? "0") || 0,
              };
              const existing = await tenant.ga4TrafficDaily.findFirst({
                where: { websiteId: job.websiteId, date },
                select: { id: true },
              });
              if (existing) {
                await tenant.ga4TrafficDaily.update({ where: { id: existing.id }, data });
              } else {
                await tenant.ga4TrafficDaily.create({
                  data: { organizationId: job.organizationId, websiteId: job.websiteId, date, ...data },
                });
              }
              dailyRows += 1;
            }

            const landing = await adapter.runReport(propertyId, {
              startDate: range.start,
              endDate: range.end,
              dimensions: ["date", "landingPage"],
              metrics: ["sessions", "conversions", "totalRevenue", "engagementRate"],
              organicOnly: true,
            });
            for (const row of landing) {
              const rawDate = row.dimensions["date"] ?? "";
              const date = new Date(`${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}T00:00:00.000Z`);
              const landingPage = row.dimensions["landingPage"] ?? "";
              const data = {
                sessions: Number.parseInt(row.metrics["sessions"] ?? "0", 10) || 0,
                conversions: Number.parseFloat(row.metrics["conversions"] ?? "0") || 0,
                totalRevenue: Number.parseFloat(row.metrics["totalRevenue"] ?? "0") || 0,
                engagementRate: Number.parseFloat(row.metrics["engagementRate"] ?? "0") || 0,
              };
              const existing = await tenant.ga4LandingPage.findFirst({
                where: { websiteId: job.websiteId, date, landingPage },
                select: { id: true },
              });
              if (existing) {
                await tenant.ga4LandingPage.update({ where: { id: existing.id }, data });
              } else {
                await tenant.ga4LandingPage.create({
                  data: { organizationId: job.organizationId, websiteId: job.websiteId, date, landingPage, ...data },
                });
              }
              landingRows += 1;
            }
          }

          await this.markSynced(tenant, integration, end);
          log.info({ dailyRows, landingRows, start, end }, "ga4 sync completed");
          return { integrationId: integration.id, status: "CONNECTED", start, end, dailyRows, landingRows };
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await runWithTenant({ organizationId: job.organizationId, actorId: job.actorId ?? null }, async () =>
        this.markError(clients.tenant, job.integrationId, message),
      ).catch(() => undefined);
      log.error({ err: message }, "ga4 sync failed");
      if (error instanceof GoogleRateLimitedError) throw error;
      return { integrationId: job.integrationId, status: "ERROR", error: message };
    } finally {
      await clients.tenant.$disconnect().catch(() => undefined);
      await clients.base.$disconnect().catch(() => undefined);
    }
  }
}
