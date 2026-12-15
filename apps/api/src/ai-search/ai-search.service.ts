import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { encryptText } from "@seo/crypto";
import {
  AI_PROVIDER_CATALOG,
  getProviderCatalogEntry,
  providerIdToEngine,
  type AiProviderId,
} from "@seo/ai-search";
import type { CursorPagination } from "@seo/types";
import type {
  ConnectAiProviderInput,
  CreateAiPromptInput,
  RunAiVisibilityInput,
  UpdateAiPromptInput,
} from "@seo/validators";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { AiSearchQueueService } from "./ai-search-queue.service.js";

const DEMO_MESSAGE =
  "No AI search provider is configured — GEO checks are in a disconnected/demo state. Connect a provider API key to run real web-grounded checks; nothing is fabricated.";

/**
 * GEO / AI Search visibility (Module 4):
 * - Provider credentials AES-256-GCM encrypted (ADR-009) on Integration
 *   rows typed PERPLEXITY/GEMINI/OPENROUTER/OPENAI_CHAT.
 * - Monitored prompt sets (AiPrompt) executed on demand (and schedulable)
 *   through the BullMQ `ai-visibility` queue; the worker grounds answers
 *   via authorized APIs only and aggregates daily AiVisibilityResult rows.
 * - Unconfigured providers surface an explicit demo state everywhere.
 */
@Injectable()
export class AiSearchService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AiSearchQueueService) private readonly queue: AiSearchQueueService,
  ) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  private providerIntegrationType(providerId: string): string {
    return providerId; // IntegrationType values mirror provider ids
  }

  private async findProviderIntegration(organizationId: string, actorId: string, providerId: string, projectId?: string) {
    const integrations = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findMany({
        where: { type: this.providerIntegrationType(providerId) as never, deletedAt: null },
        include: { credentials: { where: { deletedAt: null }, select: { id: true }, take: 1 } },
        orderBy: { createdAt: "desc" },
      }),
    );
    if (projectId) {
      const scoped = integrations.filter((i) => {
        const cfg = (i.config ?? {}) as Record<string, unknown>;
        return cfg["projectId"] === undefined || cfg["projectId"] === projectId;
      });
      return scoped[0] ?? null;
    }
    return integrations[0] ?? null;
  }

  /** Provider catalog with per-project configured/demo status. */
  async providers(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const entries = [];
    for (const entry of AI_PROVIDER_CATALOG) {
      const integration = await this.findProviderIntegration(organizationId, actorId, entry.id, projectId);
      const configured = Boolean(integration && integration.credentials.length > 0);
      entries.push({
        id: entry.id,
        displayName: entry.displayName,
        grounded: entry.grounded,
        defaultModel: entry.defaultModel,
        description: entry.description,
        configured,
        connectionState: configured ? "configured" : "unconfigured",
        demo: !configured,
      });
    }
    const anyConfigured = entries.some((e) => e.configured);
    return {
      projectId,
      providers: entries,
      demo: !anyConfigured,
      ...(anyConfigured ? {} : { message: DEMO_MESSAGE }),
    };
  }

  /** Stores an encrypted provider credential (health is proven on first check, never faked). */
  async connectProvider(
    organizationId: string,
    actorId: string,
    projectId: string,
    providerId: string,
    input: ConnectAiProviderInput,
  ) {
    await this.assertProject(organizationId, actorId, projectId);
    const catalog = getProviderCatalogEntry(providerId);
    if (!catalog) throw new BadRequestException(`Unknown AI provider: ${providerId}`);
    const encrypted = encryptText(
      JSON.stringify({ apiKey: input.apiKey, ...(input.model ? { model: input.model } : {}) }),
      this.config.ENCRYPTION_MASTER_KEY,
    );

    const existing = await this.findProviderIntegration(organizationId, actorId, providerId, projectId);
    const integrationId = await this.prisma.withOrganization(organizationId, actorId, async () => {
      if (existing) {
        await this.prisma.tenant.apiCredential.deleteMany({ where: { integrationId: existing.id } });
        await this.prisma.tenant.integration.update({
          where: { id: existing.id },
          data: { status: "PENDING", lastError: null },
        });
        return existing.id;
      }
      const created = await this.prisma.tenant.integration.create({
        data: {
          organizationId,
          type: this.providerIntegrationType(providerId) as never,
          name: `AI Search: ${catalog.displayName}`,
          config: { providerId, projectId },
          status: "PENDING",
        },
      });
      return created.id;
    });
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.apiCredential.create({
        data: {
          organizationId,
          integrationId,
          name: `${catalog.displayName} API key`,
          encryptedData: encrypted.cipherText,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
        },
      }),
    );
    return {
      providerId,
      configured: true,
      connectionState: "configured",
      message: "Credential stored encrypted. Run a visibility check to verify live access.",
      integrationId,
    };
  }

  async disconnectProvider(organizationId: string, actorId: string, projectId: string, providerId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const integration = await this.findProviderIntegration(organizationId, actorId, providerId, projectId);
    if (!integration) throw new NotFoundException("Provider integration not found");
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.apiCredential.deleteMany({ where: { integrationId: integration.id } });
      await this.prisma.tenant.integration.delete({ where: { id: integration.id } });
    });
  }

  // ── monitored prompts ─────────────────────────────────────────────────────

  async listPrompts(organizationId: string, actorId: string, projectId: string, pagination: CursorPagination) {
    await this.assertProject(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.findMany({
        where: { projectId, isActive: true },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async createPrompt(organizationId: string, actorId: string, projectId: string, input: CreateAiPromptInput) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.create({
        data: {
          organizationId,
          projectId,
          prompt: input.prompt,
          ...(input.label ? { label: input.label } : {}),
          ...(input.engine ? { engine: input.engine } : {}),
        },
      }),
    );
  }

  async updatePrompt(organizationId: string, actorId: string, promptId: string, input: UpdateAiPromptInput) {
    const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.findFirst({ where: { id: promptId }, select: { id: true } }).then(async (found) => {
        if (!found) return null;
        return this.prisma.tenant.aiPrompt.update({
          where: { id: promptId },
          data: {
            ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
            ...(input.label !== undefined ? { label: input.label } : {}),
            ...(input.engine !== undefined ? { engine: input.engine } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });
      }),
    );
    if (!updated) throw new NotFoundException("AI prompt not found");
    return updated;
  }

  async removePrompt(organizationId: string, actorId: string, promptId: string): Promise<void> {
    const found = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.findFirst({ where: { id: promptId }, select: { id: true } }),
    );
    if (!found) throw new NotFoundException("AI prompt not found");
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.delete({ where: { id: promptId } }),
    );
  }

  // ── checks ────────────────────────────────────────────────────────────────

  private async brandTerms(organizationId: string, actorId: string, projectId: string): Promise<string[]> {
    const [entities, websites] = await this.prisma.withOrganization(organizationId, actorId, async () =>
      Promise.all([
        this.prisma.tenant.entity.findMany({
          where: { projectId },
          select: { name: true },
          take: 20,
        }),
        this.prisma.tenant.website.findMany({
          where: { projectId },
          select: { name: true, url: true },
          take: 5,
        }),
      ]),
    );
    const terms = new Set<string>();
    for (const entity of entities) terms.add(entity.name);
    for (const website of websites) {
      terms.add(website.name);
      try {
        terms.add(new URL(website.url).hostname.replace(/^www\./, ""));
      } catch {
        terms.add(website.url);
      }
    }
    return [...terms].filter((t) => t.trim().length > 0);
  }

  /**
   * Enqueues visibility checks for active prompts × configured providers.
   * With no provider configured this returns an explicit unconfigured/demo
   * result — no jobs are fabricated.
   */
  async runChecks(organizationId: string, actorId: string, projectId: string, input: RunAiVisibilityInput = {}) {
    await this.assertProject(organizationId, actorId, projectId);
    const prompts = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiPrompt.findMany({
        where: {
          projectId,
          isActive: true,
          ...(input.promptIds ? { id: { in: input.promptIds } } : {}),
        },
        take: 100,
      }),
    );
    if (prompts.length === 0) {
      throw new BadRequestException("No active monitored prompts for this project — create prompts first");
    }

    const requestedEngines = input.engines?.map((e) => (e === "CHATGPT_SEARCH" ? "OPENAI_CHAT" : e)) ?? [];
    const configuredProviders: AiProviderId[] = [];
    for (const entry of AI_PROVIDER_CATALOG) {
      if (requestedEngines.length > 0 && !requestedEngines.includes(entry.id)) continue;
      const integration = await this.findProviderIntegration(organizationId, actorId, entry.id, projectId);
      if (integration && integration.credentials.length > 0) configuredProviders.push(entry.id);
    }
    if (configuredProviders.length === 0) {
      return {
        status: "unconfigured" as const,
        demo: true,
        queued: 0,
        message: DEMO_MESSAGE,
      };
    }

    const brandTerms = await this.brandTerms(organizationId, actorId, projectId);
    const competitors = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.competitor.findMany({
        where: { projectId },
        select: { id: true, name: true },
        take: 50,
      }),
    );

    const jobIds: string[] = [];
    for (const prompt of prompts) {
      for (const providerId of configuredProviders) {
        const engine = providerIdToEngine(providerId);
        if (prompt.engine && prompt.engine !== engine) continue;
        const jobId = await this.queue.enqueueCheck({
          organizationId,
          ...(actorId ? { actorId } : {}),
          projectId,
          promptId: prompt.id,
          prompt: prompt.prompt,
          providerId,
          brandTerms,
          competitors,
          idempotencyKey: `ai-${prompt.id}-${providerId}-${Date.now()}`,
        });
        jobIds.push(jobId);
      }
    }
    return { status: "queued" as const, demo: false, queued: jobIds.length, jobIds };
  }

  /** Dashboard payload: recent checks, per-engine mention rates, top cited URLs, competitor share of voice. */
  async dashboard(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const checks = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiVisibilityCheck.findMany({
        where: { projectId },
        orderBy: { checkedAt: "desc" },
        take: 200,
      }),
    );
    const providers = await this.providers(organizationId, actorId, projectId);

    const byEngine = new Map<string, { total: number; mentioned: number; citations: number }>();
    const citedUrls = new Map<string, number>();
    const competitorMentions = new Map<string, number>();
    for (const check of checks) {
      const agg = byEngine.get(check.engine) ?? { total: 0, mentioned: 0, citations: 0 };
      agg.total += 1;
      if (check.brandMentioned) agg.mentioned += 1;
      const citations = Array.isArray(check.citations) ? (check.citations as Array<{ url?: string }>) : [];
      agg.citations += citations.length;
      for (const citation of citations) {
        if (citation.url) citedUrls.set(citation.url, (citedUrls.get(citation.url) ?? 0) + 1);
      }
      const mentions = (check.competitorMentions ?? []) as Array<{ name?: string; mentioned?: boolean }>;
      for (const mention of mentions) {
        if (mention.name && mention.mentioned) {
          competitorMentions.set(mention.name, (competitorMentions.get(mention.name) ?? 0) + 1);
        }
      }
      byEngine.set(check.engine, agg);
    }

    const totalChecks = checks.length;
    const totalMentions = [...competitorMentions.values()].reduce((a, b) => a + b, 0);
    return {
      projectId,
      demo: providers.demo,
      ...(providers.demo ? { message: DEMO_MESSAGE } : {}),
      providers: providers.providers,
      totalChecks,
      brandMentionRate:
        totalChecks > 0 ? Number(((checks.filter((c) => c.brandMentioned).length / totalChecks) * 100).toFixed(1)) : null,
      byEngine: [...byEngine.entries()].map(([engine, agg]) => ({
        engine,
        checks: agg.total,
        mentions: agg.mentioned,
        mentionRate: agg.total > 0 ? Number(((agg.mentioned / agg.total) * 100).toFixed(1)) : 0,
        citations: agg.citations,
      })),
      topCitedUrls: [...citedUrls.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([url, count]) => ({ url, count })),
      competitorShareOfVoice: [...competitorMentions.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, mentions]) => ({
          competitor: name,
          mentions,
          share: totalMentions > 0 ? Number(((mentions / totalMentions) * 100).toFixed(1)) : 0,
        })),
      recentChecks: checks.slice(0, 20),
    };
  }

  /** Daily visibility trend series (optionally single engine). */
  async trends(organizationId: string, actorId: string, projectId: string, engine?: string, days = 30) {
    await this.assertProject(organizationId, actorId, projectId);
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - Math.min(Math.max(days, 1), 365));
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.aiVisibilityResult.findMany({
        where: {
          projectId,
          date: { gte: since },
          ...(engine ? { engine: engine as never } : {}),
        },
        orderBy: { date: "asc" },
        take: 1_000,
      }),
    );
    return { projectId, days, series: rows };
  }
}
