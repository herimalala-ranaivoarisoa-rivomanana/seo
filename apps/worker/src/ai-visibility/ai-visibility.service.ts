import { z } from "zod";
import type { Logger } from "pino";
import { decryptText } from "@seo/crypto";
import {
  createAiSearchProvider,
  type AiProviderId,
  type AiSearchProvider,
} from "@seo/ai-search";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";

/**
 * AI visibility check processor (GEO, Module 4).
 * Executes one monitored prompt against one web-grounded provider using
 * AES-256-GCM-decrypted credentials (ADR-009), extracts brand/competitor
 * mentions + sentiment (deterministic lexicon), persists the
 * AiVisibilityCheck, and recomputes today's AiVisibilityResult aggregate:
 *   visibilityScore = round(mentionRate*65 + min(35, avgCitationsPerCheck*7))
 * Explicitly a grounded-response measurement — raw LLM completions are
 * never used (adapters only call web-grounded surfaces).
 */

export const aiVisibilityJobSchema = z.object({
  organizationId: z.string().min(1),
  actorId: z.string().min(1).optional(),
  projectId: z.string().min(1),
  promptId: z.string().min(1).optional(),
  prompt: z.string().min(1),
  providerId: z.enum(["PERPLEXITY", "GEMINI", "OPENROUTER", "OPENAI_CHAT"]),
  brandTerms: z.array(z.string().min(1)).default([]),
  competitors: z
    .array(z.object({ id: z.string().min(1), name: z.string().min(1) }))
    .default([]),
  idempotencyKey: z.string().min(1),
});
export type AiVisibilityJobData = z.infer<typeof aiVisibilityJobSchema>;

export interface AiVisibilityDeps {
  prismaFactory?: () => { base: PrismaClient; tenant: TenantPrismaClient };
  providerFactory?: (providerId: AiProviderId, credentials: { apiKey: string; model?: string }) => AiSearchProvider;
}

const POSITIVE_WORDS = ["best", "excellent", "great", "leading", "trusted", "popular", "recommended", "award", "top-rated", "innovative"];
const NEGATIVE_WORDS = ["poor", "bad", "worst", "slow", "expensive", "unreliable", "scam", "avoid", "disappointing", "overpriced"];

export function classifySentimentAround(text: string, term: string | undefined): "POSITIVE" | "NEGATIVE" | "NEUTRAL" | null {
  if (!term) return null;
  const lower = text.toLowerCase();
  const termLower = term.toLowerCase();
  const index = lower.indexOf(termLower);
  if (index === -1) return null;
  // Scope scoring to the sentence(s) mentioning the term, so sentiment about
  // a competitor in a neighboring sentence does not contaminate the brand score.
  const sentences = lower.split(/[.!?]+\s+/).filter((s) => s.includes(termLower));
  const windowText = sentences.length > 0 ? sentences.join(". ") : lower.slice(Math.max(0, index - 160), index + term.length + 160);
  const positives = POSITIVE_WORDS.filter((w) => windowText.includes(w)).length;
  const negatives = NEGATIVE_WORDS.filter((w) => windowText.includes(w)).length;
  if (positives > negatives) return "POSITIVE";
  if (negatives > positives) return "NEGATIVE";
  return "NEUTRAL";
}

function engineForProvider(providerId: AiProviderId): "PERPLEXITY" | "GEMINI" | "OPENROUTER" | "CHATGPT_SEARCH" {
  return providerId === "OPENAI_CHAT" ? "CHATGPT_SEARCH" : providerId;
}

function integrationTypeForProvider(providerId: AiProviderId): string {
  return providerId;
}

export class AiVisibilityService {
  constructor(
    private readonly logger: Logger,
    private readonly deps: AiVisibilityDeps = {},
  ) {}

  /** Executes one visibility check job and updates the daily aggregate. */
  async runCheck(rawData: unknown): Promise<Record<string, unknown>> {
    const job = aiVisibilityJobSchema.parse(rawData);
    const log = this.logger.child({
      projectId: job.projectId,
      providerId: job.providerId,
      organizationId: job.organizationId,
    });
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
    job: AiVisibilityJobData,
    log: Logger,
  ): Promise<Record<string, unknown>> {
    const integration = await tenant.integration.findFirst({
      where: { type: integrationTypeForProvider(job.providerId) as never },
      include: { credentials: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 1 } },
    });
    if (!integration) throw new Error(`No ${job.providerId} integration connected for this organization`);
    const credential = integration.credentials[0];
    if (!credential) throw new Error(`No stored credential for ${job.providerId} integration`);

    const masterKey = process.env.ENCRYPTION_MASTER_KEY;
    if (!masterKey) throw new Error("ENCRYPTION_MASTER_KEY is not configured in the worker");
    const payload = JSON.parse(
      decryptText(
        { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
        masterKey,
      ),
    ) as { apiKey?: string; model?: string };
    const apiKey = payload.apiKey ?? "";
    const provider =
      this.deps.providerFactory?.(job.providerId, { apiKey, ...(payload.model ? { model: payload.model } : {}) }) ??
      createAiSearchProvider(job.providerId, { apiKey, ...(payload.model ? { model: payload.model } : {}) });

    const result = await provider.search(job.prompt);
    const lower = result.responseText.toLowerCase();
    const brandTerm = job.brandTerms.find((term) => lower.includes(term.toLowerCase()));
    const brandMentioned = Boolean(brandTerm);
    const sentiment = brandTerm ? classifySentimentAround(result.responseText, brandTerm) : null;
    const competitorMentions = job.competitors.map((competitor) => {
      const mentioned = lower.includes(competitor.name.toLowerCase());
      return {
        competitorId: competitor.id,
        name: competitor.name,
        mentioned,
        sentiment: mentioned ? classifySentimentAround(result.responseText, competitor.name) : null,
      };
    });
    const engine = engineForProvider(job.providerId);

    const check = await tenant.aiVisibilityCheck.create({
      data: {
        organizationId: job.organizationId,
        projectId: job.projectId,
        engine,
        query: job.prompt.slice(0, 500),
        prompt: job.prompt,
        response: result.responseText,
        citations: result.citations.map((c, index) => ({
          url: c.url,
          ...(c.title ? { title: c.title } : {}),
          ...(c.snippet ? { snippet: c.snippet } : {}),
          position: c.position ?? index + 1,
        })),
        brandMentioned,
        competitorMentions,
        sentiment,
      },
    });

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const todays = await tenant.aiVisibilityCheck.findMany({
      where: { projectId: job.projectId, engine, checkedAt: { gte: today } },
      select: { brandMentioned: true, citations: true, sentiment: true, competitorMentions: true },
      take: 500,
    });
    const mentionCount = todays.filter((c) => c.brandMentioned).length;
    const mentionRate = todays.length > 0 ? mentionCount / todays.length : 0;
    const citationTotal = todays.reduce((sum, c) => sum + (Array.isArray(c.citations) ? c.citations.length : 0), 0);
    const avgCitations = todays.length > 0 ? citationTotal / todays.length : 0;
    const visibilityScore = Math.round(mentionRate * 65 + Math.min(35, avgCitations * 7));
    const sentimentValues = todays.map((c) => (c.sentiment === "POSITIVE" ? 1 : c.sentiment === "NEGATIVE" ? -1 : 0));
    const sentimentScore =
      sentimentValues.length > 0
        ? Number((sentimentValues.reduce<number>((a, b) => a + b, 0) / sentimentValues.length).toFixed(3))
        : 0;
    const competitorCounts = new Map<string, { mentions: number }>();
    for (const checkRow of todays) {
      const mentions = (checkRow.competitorMentions ?? []) as Array<{ name?: string; mentioned?: boolean }>;
      for (const mention of mentions) {
        if (mention.name && mention.mentioned) {
          const current = competitorCounts.get(mention.name) ?? { mentions: 0 };
          current.mentions += 1;
          competitorCounts.set(mention.name, current);
        }
      }
    }
    const competitorComparison: Record<string, { mentions: number }> = {};
    for (const [name, value] of competitorCounts) competitorComparison[name] = value;

    const dateOnly = new Date(today);
    const existing = await tenant.aiVisibilityResult.findFirst({
      where: { projectId: job.projectId, engine, date: dateOnly },
      select: { id: true },
    });
    const aggregateData = {
      organizationId: job.organizationId,
      projectId: job.projectId,
      engine,
      date: dateOnly,
      visibilityScore,
      mentionCount,
      citationCount: citationTotal,
      sentimentScore,
      competitorComparison,
    };
    if (existing) {
      await tenant.aiVisibilityResult.update({ where: { id: existing.id }, data: aggregateData });
    } else {
      await tenant.aiVisibilityResult.create({ data: aggregateData });
    }

    log.info({ checkId: check.id, brandMentioned, citations: result.citations.length }, "ai visibility check completed");
    return {
      checkId: check.id,
      providerId: job.providerId,
      engine,
      brandMentioned,
      citationCount: result.citations.length,
      visibilityScore,
    };
  }
}
