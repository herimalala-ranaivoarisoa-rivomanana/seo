import { z } from "zod";
import type { Logger } from "pino";
import { decryptText } from "@seo/crypto";
import {
  RateLimitedError,
  ShopifyAdapter,
  WordPressAdapter,
  type CmsAdapter,
} from "@seo/cms-adapters";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";

/**
 * CMS sync processor (Module 3): imports Shopify/WordPress catalogs into
 * CatalogItem rows (and WebsitePage rows when the integration config maps
 * to a website), decrypting AES-256-GCM credentials in-process only
 * (ADR-009). Integration status/lastSyncAt/lastError are updated on every
 * outcome — failures surface explicitly, never as fabricated data.
 */

export const cmsSyncJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  integrationId: z.string().min(1),
  idempotencyKey: z.string().min(1),
});
export type CmsSyncJobData = z.infer<typeof cmsSyncJobSchema>;

export interface CmsSyncDeps {
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
  /** Adapter factory override (tests inject fakes); receives decrypted payload. */
  adapterFactory?: (type: string, payload: Record<string, unknown>, config: Record<string, unknown>) => CmsAdapter;
}

function decryptPayload(credential: { encryptedData: string; iv: string; authTag: string }): Record<string, unknown> {
  const masterKey = process.env.ENCRYPTION_MASTER_KEY;
  if (!masterKey) throw new Error("ENCRYPTION_MASTER_KEY is not configured in the worker");
  const plaintext = decryptText(
    { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
    masterKey,
  );
  return JSON.parse(plaintext) as Record<string, unknown>;
}

function defaultAdapterFactory(type: string, payload: Record<string, unknown>): CmsAdapter {
  if (type === "SHOPIFY") {
    return new ShopifyAdapter({
      shopDomain: String(payload["shopDomain"] ?? ""),
      accessToken: String(payload["accessToken"] ?? ""),
    });
  }
  if (type === "WORDPRESS") {
    return new WordPressAdapter({
      siteUrl: String(payload["siteUrl"] ?? ""),
      username: String(payload["username"] ?? ""),
      applicationPassword: String(payload["applicationPassword"] ?? ""),
    });
  }
  throw new Error(`Unsupported integration type: ${type}`);
}

export class CmsSyncService {
  constructor(
    private readonly logger: Logger,
    private readonly deps: CmsSyncDeps = {},
  ) {}

  /** Executes one sync job (`sync:shopify` / `sync:wordpress`). */
  async runSync(rawData: unknown): Promise<Record<string, unknown>> {
    const job = cmsSyncJobSchema.parse(rawData);
    const log = this.logger.child({ integrationId: job.integrationId, organizationId: job.organizationId });
    const clients =
      this.deps.prismaFactory?.() ??
      (() => {
        const base = createBasePrismaClient();
        return { base, tenant: createTenantPrismaClient(createBasePrismaClient()) };
      })();
    try {
      return await runWithTenant(
        { organizationId: job.organizationId, actorId: job.actorId ?? null },
        async () => this.execute(clients.tenant, job, log),
      );
    } finally {
      await clients.tenant.$disconnect().catch(() => undefined);
      await clients.base.$disconnect().catch(() => undefined);
    }
  }

  private async execute(
    tenant: TenantPrismaClient,
    job: CmsSyncJobData,
    log: Logger,
  ): Promise<Record<string, unknown>> {
    const integration = await tenant.integration.findFirst({
      where: { id: job.integrationId },
      include: { credentials: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!integration) throw new Error(`Integration ${job.integrationId} not found`);
    const credential = integration.credentials[0];
    if (!credential) throw new Error(`Integration ${job.integrationId} has no stored credential`);

    const config = (integration.config ?? {}) as Record<string, unknown>;
    const payload = decryptPayload(credential);
    const factory = this.deps.adapterFactory ?? defaultAdapterFactory;
    const adapter = factory(integration.type, payload, config);

    const markFailure = async (message: string) => {
      await tenant.integration
        .update({ where: { id: integration.id }, data: { status: "ERROR", lastError: message } })
        .catch(() => undefined);
    };

    let items: Awaited<ReturnType<CmsAdapter["listCatalog"]>>;
    try {
      items = await adapter.listCatalog();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await markFailure(message);
      log.error({ err: message }, "cms sync failed during import");
      if (error instanceof RateLimitedError) throw error; // BullMQ backoff retry
      return { integrationId: integration.id, status: "ERROR", imported: 0, error: message };
    }

    const websiteId = typeof config["websiteId"] === "string" ? (config["websiteId"] as string) : null;
    let pagesUpserted = 0;
    for (const item of items) {
      const data = {
        organizationId: job.organizationId,
        integrationId: integration.id,
        kind: item.kind,
        externalId: item.externalId,
        title: item.title,
        ...(item.url !== undefined ? { url: item.url } : {}),
        ...(item.handle !== undefined ? { handle: item.handle } : {}),
        ...(item.description !== undefined ? { description: item.description } : {}),
        ...(item.seoTitle !== undefined ? { seoTitle: item.seoTitle } : {}),
        ...(item.seoDescription !== undefined ? { seoDescription: item.seoDescription } : {}),
        ...(item.price !== undefined ? { price: item.price } : {}),
        ...(item.currency !== undefined ? { currency: item.currency } : {}),
        available: item.available,
        ...(item.imageUrl !== undefined ? { imageUrl: item.imageUrl } : {}),
        ...(item.imageAlt !== undefined ? { imageAlt: item.imageAlt } : {}),
        raw: item.raw,
      };
      const existing = await tenant.catalogItem.findFirst({
        where: { integrationId: integration.id, kind: item.kind, externalId: item.externalId },
        select: { id: true },
      });
      if (existing) {
        await tenant.catalogItem.update({ where: { id: existing.id }, data });
      } else {
        await tenant.catalogItem.create({ data });
      }

      if (websiteId && item.url) {
        const segments = (() => {
          try {
            return new URL(item.url).pathname.split("/").filter(Boolean).length;
          } catch {
            return 1;
          }
        })();
        const existingPage = await tenant.websitePage.findFirst({
          where: { websiteId, url: item.url },
          select: { id: true },
        });
        const pageData = {
          organizationId: job.organizationId,
          websiteId,
          url: item.url,
          depth: segments,
          statusCode: 200,
          title: item.title,
          ...(item.seoDescription !== undefined ? { metaDescription: item.seoDescription } : {}),
          crawledAt: new Date(),
        };
        if (existingPage) {
          await tenant.websitePage.update({ where: { id: existingPage.id }, data: pageData });
        } else {
          await tenant.websitePage.create({ data: pageData });
        }
        pagesUpserted += 1;
      }
    }

    await tenant.integration.update({
      where: { id: integration.id },
      data: { status: "CONNECTED", lastSyncAt: new Date(), lastError: null },
    });
    log.info({ imported: items.length, pagesUpserted }, "cms sync completed");
    return {
      integrationId: integration.id,
      status: "CONNECTED",
      imported: items.length,
      pagesUpserted,
    };
  }
}
