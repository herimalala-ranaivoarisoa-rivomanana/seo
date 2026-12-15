import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { encryptText, decryptText } from "@seo/crypto";
import {
  ShopifyAdapter,
  WordPressAdapter,
  buildShopifyAuthorizeUrl,
  exchangeShopifyCode,
  type CmsAdapter,
} from "@seo/cms-adapters";
import type { CursorPagination } from "@seo/types";
import type {
  ConnectShopifyInput,
  ConnectWordpressInput,
  CreateMetadataChangeInput,
  RejectChangeInput,
  ShopifyCallbackInput,
} from "@seo/validators";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { IntegrationsQueueService } from "./integrations-queue.service.js";

const SYNC_SCOPES = ["read_products", "write_products", "read_content", "write_content", "read_pages", "write_pages", "read_online_store_pages"];

export const ALL_PROJECT_TYPES = ["ECOMMERCE", "SAAS", "CONTENT", "LOCAL"] as const;

export interface IntegrationTypeGuidance {
  type: string;
  supportedProjectTypes: string[];
  recommendedProjectTypes: string[];
  guidanceNote: string;
  status: "available" | "planned" | "builtin";
  activeByDefault?: boolean;
}

/**
 * Project-type harmonization (post-Phase 5):
 * WordPress is recommended for CONTENT/LOCAL/SAAS blogs, Shopify for
 * ECOMMERCE, GSC/GA4 are universal (OAuth wiring lands in Phase 6), and
 * the built-in crawler is active by default for every project type.
 */
export const INTEGRATION_GUIDANCE: IntegrationTypeGuidance[] = [
  {
    type: "WORDPRESS",
    supportedProjectTypes: ["CONTENT", "LOCAL", "SAAS"],
    recommendedProjectTypes: ["CONTENT", "LOCAL", "SAAS"],
    guidanceNote: "Recommended for CONTENT, LOCAL, and SAAS blogs (posts/pages import + approved metadata updates).",
    status: "available",
  },
  {
    type: "SHOPIFY",
    supportedProjectTypes: ["ECOMMERCE"],
    recommendedProjectTypes: ["ECOMMERCE"],
    guidanceNote: "Recommended for ECOMMERCE stores (products/collections/pages import + approved metadata updates).",
    status: "available",
  },
  {
    type: "GSC",
    supportedProjectTypes: [...ALL_PROJECT_TYPES],
    recommendedProjectTypes: [...ALL_PROJECT_TYPES],
    guidanceNote: "Universal across all project types — OAuth wiring arrives in Phase 6 (SEO Data Engineering).",
    status: "planned",
  },
  {
    type: "GA4",
    supportedProjectTypes: [...ALL_PROJECT_TYPES],
    recommendedProjectTypes: [...ALL_PROJECT_TYPES],
    guidanceNote: "Universal across all project types — OAuth wiring arrives in Phase 6 (SEO Data Engineering).",
    status: "planned",
  },
  {
    type: "CRAWLER",
    supportedProjectTypes: [...ALL_PROJECT_TYPES],
    recommendedProjectTypes: [...ALL_PROJECT_TYPES],
    guidanceNote:
      "Built-in Web Crawler — active by default for every project type without a CMS connection. LOCAL businesses and custom CONTENT sites without WordPress/Shopify are analyzed directly via the crawler (and GSC from Phase 6).",
    status: "builtin",
    activeByDefault: true,
  },
];

function guidanceForType(type: string): IntegrationTypeGuidance {
  return (
    INTEGRATION_GUIDANCE.find((g) => g.type === type) ?? {
      type,
      supportedProjectTypes: [...ALL_PROJECT_TYPES],
      recommendedProjectTypes: [],
      guidanceNote: "Universal — available for all project types.",
      status: "available" as const,
    }
  );
}

/**
 * CMS integrations (Module 3, ADR-009):
 * - Credentials encrypted at rest (AES-256-GCM via @seo/crypto); plaintext
 *   exists only transiently in memory (connect/approve/sync decryption).
 * - Shopify OAuth (authorize URL + code exchange when app credentials are
 *   configured) and direct access-token connections; WordPress Application
 *   Password connections verified live against `/wp-json/wp/v2/users/me`.
 * - Metadata updates NEVER apply directly: they are recorded as
 *   CmsMetadataChange rows (before/after snapshots) and mutate the CMS
 *   only after `approveChange`.
 * - Unconfigured integrations surface an explicit `unconfigured`/demo
 *   state — live CMS data is never fabricated.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(IntegrationsQueueService) private readonly queue: IntegrationsQueueService,
  ) {}

  // ── credential helpers ────────────────────────────────────────────────────

  private encryptPayload(payload: Record<string, unknown>): { encryptedData: string; iv: string; authTag: string } {
    const encrypted = encryptText(JSON.stringify(payload), this.config.ENCRYPTION_MASTER_KEY);
    return { encryptedData: encrypted.cipherText, iv: encrypted.iv, authTag: encrypted.authTag };
  }

  private decryptPayload(credential: { encryptedData: string; iv: string; authTag: string }): Record<string, unknown> {
    const plaintext = decryptText(
      { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
      this.config.ENCRYPTION_MASTER_KEY,
    );
    return JSON.parse(plaintext) as Record<string, unknown>;
  }

  private adapterFor(type: string, payload: Record<string, unknown>, config: Record<string, unknown>): CmsAdapter {
    if (type === "SHOPIFY") {
      return new ShopifyAdapter({
        shopDomain: String(payload["shopDomain"] ?? config["shopDomain"] ?? ""),
        accessToken: String(payload["accessToken"] ?? ""),
        ...(typeof config["apiBaseUrl"] === "string" ? { apiBaseUrl: config["apiBaseUrl"] } : {}),
      });
    }
    return new WordPressAdapter({
      siteUrl: String(payload["siteUrl"] ?? config["siteUrl"] ?? ""),
      username: String(payload["username"] ?? ""),
      applicationPassword: String(payload["applicationPassword"] ?? ""),
    });
  }

  private connectionState(status: string, hasCredential: boolean): string {
    if (!hasCredential) return "unconfigured";
    if (status === "CONNECTED") return "connected";
    if (status === "ERROR") return "error";
    if (status === "EXPIRED") return "expired";
    return "disconnected";
  }

  private toStatusView(integration: {
    id: string;
    type: string;
    name: string;
    status: string;
    lastSyncAt: Date | null;
    lastError: string | null;
    config: unknown;
    credentials: Array<{ id: string }>;
  }) {
    const hasCredential = integration.credentials.length > 0;
    const state = this.connectionState(integration.status, hasCredential);
    const guidance = guidanceForType(integration.type);
    return {
      id: integration.id,
      type: integration.type,
      name: integration.name,
      status: integration.status,
      configured: hasCredential,
      connectionState: state,
      demo: !hasCredential,
      message: hasCredential
        ? state === "connected"
          ? "Connected — live CMS data available after sync."
          : state === "error"
            ? `Connection error: ${integration.lastError ?? "unknown error"}`
            : "Credential stored — run a sync to verify the connection."
        : "No credentials configured — demo/unconfigured state. Connect credentials to see live CMS data; nothing is fabricated.",
      lastSyncAt: integration.lastSyncAt,
      lastError: integration.lastError,
      config: sanitizeConfig(integration.config),
      supportedProjectTypes: guidance.supportedProjectTypes,
      recommendedProjectTypes: guidance.recommendedProjectTypes,
      guidanceNote: guidance.guidanceNote,
    };
  }

  private async getIntegrationOr404(organizationId: string, actorId: string, integrationId: string, withCredential = false) {
    const integration = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findFirst({
        where: { id: integrationId },
        include: {
          credentials: {
            where: { deletedAt: null },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: withCredential
              ? { id: true, encryptedData: true, iv: true, authTag: true }
              : { id: true },
          },
        },
      }),
    );
    if (!integration) throw new NotFoundException("Integration not found");
    return integration;
  }

  private async storeCredential(
    organizationId: string,
    actorId: string,
    integrationId: string,
    name: string,
    payload: Record<string, unknown>,
  ) {
    const encrypted = this.encryptPayload(payload);
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.apiCredential.create({
        data: { organizationId, integrationId, name, ...encrypted },
      }),
    );
  }

  // ── listing / status ──────────────────────────────────────────────────────

  /** Static project-type guidance catalog (mirrors the /integrations UI grouping). */
  getGuidance() {
    return INTEGRATION_GUIDANCE;
  }

  async list(organizationId: string, actorId: string) {
    const integrations = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findMany({
        include: { credentials: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
        orderBy: { createdAt: "desc" },
      }),
    );
    return integrations.map((integration) => this.toStatusView(integration));
  }

  async getStatus(organizationId: string, actorId: string, integrationId: string) {
    const integration = await this.getIntegrationOr404(organizationId, actorId, integrationId);
    return this.toStatusView(integration);
  }

  // ── Shopify ───────────────────────────────────────────────────────────────

  /** Shopify OAuth authorize URL (explicit unconfigured state without app credentials). */
  getShopifyAuthorizeUrl(shopDomain: string, redirectUri: string) {
    const clientId = process.env["SHOPIFY_CLIENT_ID"];
    if (!clientId) {
      return {
        configured: false,
        url: null as string | null,
        message:
          "Shopify OAuth app credentials are not configured (SHOPIFY_CLIENT_ID) — connect with a manual Admin API access token instead.",
      };
    }
    const state = Buffer.from(`${shopDomain}:${Date.now()}`).toString("base64url");
    return {
      configured: true,
      url: buildShopifyAuthorizeUrl({ shopDomain, clientId, scopes: SYNC_SCOPES, redirectUri, state }),
      message: "Redirect the shop owner to this URL to authorize the app.",
    };
  }

  async connectShopify(organizationId: string, actorId: string, input: ConnectShopifyInput) {
    return this.createConnectedIntegration(organizationId, actorId, {
      type: "SHOPIFY",
      name: input.name ?? input.shopDomain,
      config: {
        shopDomain: input.shopDomain,
        ...(input.apiBaseUrl ? { apiBaseUrl: input.apiBaseUrl } : {}),
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.websiteId ? { websiteId: input.websiteId } : {}),
      },
      payload: { shopDomain: input.shopDomain, accessToken: input.accessToken },
    });
  }

  async handleShopifyCallback(organizationId: string, actorId: string, input: ShopifyCallbackInput) {
    const clientId = process.env["SHOPIFY_CLIENT_ID"];
    const clientSecret = process.env["SHOPIFY_CLIENT_SECRET"];
    if (!clientId || !clientSecret) {
      throw new ServiceUnavailableException(
        "Shopify OAuth app credentials are not configured (SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET)",
      );
    }
    const { accessToken } = await exchangeShopifyCode({
      shopDomain: input.shop,
      code: input.code,
      clientId,
      clientSecret,
    });
    return this.createConnectedIntegration(organizationId, actorId, {
      type: "SHOPIFY",
      name: input.name ?? input.shop,
      config: {
        shopDomain: input.shop,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.websiteId ? { websiteId: input.websiteId } : {}),
      },
      payload: { shopDomain: input.shop, accessToken },
    });
  }

  // ── WordPress ─────────────────────────────────────────────────────────────

  async connectWordpress(organizationId: string, actorId: string, input: ConnectWordpressInput) {
    return this.createConnectedIntegration(organizationId, actorId, {
      type: "WORDPRESS",
      name: input.name ?? input.siteUrl,
      config: {
        siteUrl: input.siteUrl,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.websiteId ? { websiteId: input.websiteId } : {}),
      },
      payload: {
        siteUrl: input.siteUrl,
        username: input.username,
        applicationPassword: input.applicationPassword,
      },
    });
  }

  private async createConnectedIntegration(
    organizationId: string,
    actorId: string,
    args: { type: string; name: string; config: Record<string, unknown>; payload: Record<string, unknown> },
  ) {
    const integration = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.create({
        data: {
          organizationId,
          type: args.type as never,
          name: args.name,
          config: args.config,
          status: "PENDING",
        },
      }),
    );
    await this.storeCredential(organizationId, actorId, integration.id, `${args.type} credential`, args.payload);

    // Live verification against the CMS (never fake a CONNECTED state).
    const adapter = this.adapterFor(args.type, args.payload, args.config);
    const health = await adapter.healthCheck();
    const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.update({
        where: { id: integration.id },
        data: health.ok
          ? { status: "CONNECTED", lastError: null }
          : { status: "ERROR", lastError: health.detail },
        include: { credentials: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
      }),
    );
    return { ...this.toStatusView(updated), healthDetail: health.detail };
  }

  /** Disconnect: soft-delete integration + its credentials (tenant-scoped). */
  async disconnect(organizationId: string, actorId: string, integrationId: string): Promise<void> {
    await this.getIntegrationOr404(organizationId, actorId, integrationId);
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.apiCredential.deleteMany({ where: { integrationId } });
      await this.prisma.tenant.integration.delete({ where: { id: integrationId } });
    });
  }

  /** Enqueues a CMS sync job (worker imports; API returns immediately). */
  async sync(organizationId: string, actorId: string, integrationId: string) {
    const integration = await this.getIntegrationOr404(organizationId, actorId, integrationId);
    const credentialCount = integration.credentials.length;
    if (credentialCount === 0) {
      throw new BadRequestException(
        "Integration has no stored credentials (unconfigured) — connect it before syncing. No data was fabricated.",
      );
    }
    if (integration.type !== "SHOPIFY" && integration.type !== "WORDPRESS") {
      throw new BadRequestException(`Sync is not implemented for integration type ${integration.type} yet`);
    }
    const jobId = await this.queue.enqueueSync({
      organizationId,
      actorId,
      integrationId,
      idempotencyKey: `sync-${integrationId}-${Date.now()}`,
      type: integration.type,
    });
    return { jobId, integrationId, status: "QUEUED" as const };
  }

  // ── catalog + metadata changes (human approval gate) ─────────────────────

  async listCatalog(organizationId: string, actorId: string, integrationId: string, pagination: CursorPagination) {
    await this.getIntegrationOr404(organizationId, actorId, integrationId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.catalogItem.findMany({
        where: { integrationId },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** Records a proposed metadata change — nothing is applied to the CMS yet. */
  async createMetadataChange(
    organizationId: string,
    actorId: string,
    integrationId: string,
    input: CreateMetadataChangeInput,
  ) {
    const integration = await this.getIntegrationOr404(organizationId, actorId, integrationId);
    const item = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.catalogItem.findFirst({ where: { id: input.catalogItemId, integrationId } }),
    );
    if (!item) throw new NotFoundException("Catalog item not found for this integration — run a sync first");
    const beforeState = {
      title: item.seoTitle ?? item.title,
      description: item.seoDescription ?? item.description ?? "",
    };
    const afterState = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    };
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.cmsMetadataChange.create({
        data: {
          organizationId,
          integrationId: integration.id,
          catalogItemId: item.id,
          targetType: `${integration.type}_${item.kind}`,
          externalId: item.externalId,
          ...(item.url ? { url: item.url } : {}),
          beforeState,
          afterState,
          status: "PENDING_APPROVAL",
          requestedBy: actorId,
        },
      }),
    );
  }

  async listMetadataChanges(organizationId: string, actorId: string, integrationId: string, pagination: CursorPagination) {
    await this.getIntegrationOr404(organizationId, actorId, integrationId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.cmsMetadataChange.findMany({
        where: { integrationId },
        include: { catalogItem: { select: { id: true, title: true, kind: true, url: true } } },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /**
   * Human approval gate: applies the change through the CMS adapter NOW —
   * this is the only code path that mutates a connected CMS. Failures are
   * recorded as FAILED with the error; the catalog row is updated only on
   * confirmed success.
   */
  async approveChange(organizationId: string, actorId: string, changeId: string) {
    const change = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.cmsMetadataChange.findFirst({
        where: { id: changeId },
        include: {
          integration: {
            include: { credentials: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1 } },
          },
        },
      }),
    );
    if (!change) throw new NotFoundException("Metadata change not found");
    if (change.status !== "PENDING_APPROVAL") {
      throw new ConflictException(`Change is ${change.status} — only PENDING_APPROVAL changes can be approved`);
    }
    const credential = change.integration.credentials[0];
    if (!credential) {
      throw new BadRequestException("Integration has no stored credentials — cannot apply this change");
    }
    const payload = this.decryptPayload(credential);
    const config = (change.integration.config ?? {}) as Record<string, unknown>;
    const adapter = this.adapterFor(change.integration.type, payload, config);
    const after = (change.afterState ?? {}) as { title?: string; description?: string };

    try {
      await adapter.updateSeoMetadata(change.externalId, change.targetType, after);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.cmsMetadataChange.update({
          where: { id: changeId },
          data: { status: "FAILED", approvedBy: actorId, error: message },
        }),
      );
    }

    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const applied = await this.prisma.tenant.cmsMetadataChange.update({
        where: { id: changeId },
        data: { status: "APPLIED", approvedBy: actorId, appliedAt: new Date(), error: null },
      });
      if (change.catalogItemId) {
        await this.prisma.tenant.catalogItem.update({
          where: { id: change.catalogItemId },
          data: {
            ...(after.title !== undefined ? { seoTitle: after.title } : {}),
            ...(after.description !== undefined ? { seoDescription: after.description } : {}),
          },
        });
      }
      return applied;
    });
  }

  async rejectChange(organizationId: string, actorId: string, changeId: string, input: RejectChangeInput) {
    const change = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.cmsMetadataChange.findFirst({ where: { id: changeId }, select: { id: true, status: true } }),
    );
    if (!change) throw new NotFoundException("Metadata change not found");
    if (change.status !== "PENDING_APPROVAL") {
      throw new ConflictException(`Change is ${change.status} — only PENDING_APPROVAL changes can be rejected`);
    }
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.cmsMetadataChange.update({
        where: { id: changeId },
        data: {
          status: "REJECTED",
          approvedBy: actorId,
          ...(input.decisionNote ? { decisionNote: input.decisionNote } : {}),
        },
      }),
    );
  }
}

/** Strips secrets (never stored in config, defensive) from integration config echoed to clients. */
function sanitizeConfig(config: unknown): Record<string, unknown> {
  if (config === null || typeof config !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
    if (!/token|secret|password/i.test(key)) out[key] = value;
  }
  return out;
}
