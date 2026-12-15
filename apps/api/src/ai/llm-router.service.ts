import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createLLMProvider, chatWithTimeoutAndRetry, type LLMProvider } from "@seo/llm";
import type { IntegrationType } from "@prisma/client";
import { decryptText, encryptText } from "@seo/crypto";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";
import { PrismaService } from "../prisma/prisma.service.js";

export type LlmProviderId = "OPENROUTER" | "CLAUDE" | "OPENAI_COMPATIBLE";

export interface LlmProviderCatalogEntry {
  id: LlmProviderId;
  displayName: string;
  /** IntegrationType value storing the encrypted credential. */
  integrationType: LlmProviderId;
  defaultModel: string;
  suggestedModels: string[];
  description: string;
  envApiKeyName: string;
}

export const LLM_PROVIDER_CATALOG: LlmProviderCatalogEntry[] = [
  {
    id: "OPENROUTER",
    displayName: "OpenRouter",
    integrationType: "OPENROUTER",
    defaultModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
    suggestedModels: [
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3.5-super-vl:free",
      "nvidia/nemotron-3.5-lightning:free",
    ],
    description: "Multi-model gateway (OpenAI-compatible). Free Nemotron models listed; any OpenRouter model id works.",
    envApiKeyName: "OPENROUTER_API_KEY",
  },
  {
    id: "CLAUDE",
    displayName: "Claude API",
    integrationType: "CLAUDE",
    defaultModel: "claude-sonnet-4-5",
    suggestedModels: ["claude-sonnet-4-5", "claude-opus-4-1"],
    description: "Anthropic Claude models via the Messages API.",
    envApiKeyName: "ANTHROPIC_API_KEY",
  },
  {
    id: "OPENAI_COMPATIBLE",
    displayName: "OpenAI-compatible endpoint",
    integrationType: "OPENAI_COMPATIBLE",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o"],
    description: "Any OpenAI-compatible chat-completions endpoint (custom base URL supported).",
    envApiKeyName: "OPENAI_COMPATIBLE_API_KEY",
  },
];

/** Typed provider -> IntegrationType map (no string casts). */
const PROVIDER_INTEGRATION_TYPE: Record<LlmProviderId, IntegrationType> = {
  OPENROUTER: "OPENROUTER",
  CLAUDE: "CLAUDE",
  OPENAI_COMPATIBLE: "OPENAI_COMPATIBLE",
};

export interface ResolvedLlmProvider {
  provider: LLMProvider;
  providerId: LlmProviderId;
  source: "organization-credential" | "environment";
  defaultModel: string;
  baseUrl?: string;
}

interface StoredLlmPayload {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

/**
 * LLM routing (ADR-004/ADR-009): resolves a provider per organization from
 * AES-256-GCM encrypted credentials, falling back to environment variables.
 * When neither exists the caller gets an explicit unconfigured error — agents
 * must never fabricate model output.
 */
@Injectable()
export class LlmRouterService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private decryptPayload(credential: { encryptedData: string; iv: string; authTag: string }): StoredLlmPayload {
    const plaintext = decryptText(
      { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
      this.config.ENCRYPTION_MASTER_KEY,
    );
    return JSON.parse(plaintext) as StoredLlmPayload;
  }

  private envApiKey(providerId: LlmProviderId): string | undefined {
    if (providerId === "OPENROUTER") return this.config.OPENROUTER_API_KEY ?? this.config.OPENAI_COMPATIBLE_API_KEY;
    if (providerId === "CLAUDE") return this.config.ANTHROPIC_API_KEY;
    return this.config.OPENAI_COMPATIBLE_API_KEY;
  }

  /** Finds the organization's stored credential integration for a provider (latest). */
  async findStoredPayload(
    organizationId: string,
    actorId: string,
    providerId: LlmProviderId,
  ): Promise<StoredLlmPayload | null> {
    const integrations = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findMany({
        where: { type: PROVIDER_INTEGRATION_TYPE[providerId], deletedAt: null },
        include: {
          credentials: {
            where: { deletedAt: null },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { encryptedData: true, iv: true, authTag: true },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
      }),
    );
    const credential = integrations[0]?.credentials[0];
    if (!credential) return null;
    try {
      return this.decryptPayload(credential);
    } catch {
      return null;
    }
  }

  /** Resolves an operational LLM provider for an organization. */
  async resolve(organizationId: string, actorId: string, providerId: LlmProviderId): Promise<ResolvedLlmProvider> {
    const catalog = LLM_PROVIDER_CATALOG.find((c) => c.id === providerId);
    if (!catalog) throw new ServiceUnavailableException(`Unknown LLM provider: ${providerId}`);

    const stored = await this.findStoredPayload(organizationId, actorId, providerId);
    if (stored?.apiKey) {
      return {
        provider: this.buildProvider(providerId, stored.apiKey, stored.baseUrl),
        providerId,
        source: "organization-credential",
        defaultModel: stored.model ?? catalog.defaultModel,
        ...(stored.baseUrl ? { baseUrl: stored.baseUrl } : {}),
      };
    }

    const envKey = this.envApiKey(providerId);
    if (envKey) {
      const baseUrl =
        providerId === "OPENROUTER"
          ? this.config.OPENROUTER_API_KEY
            ? "https://openrouter.ai/api/v1"
            : this.config.OPENAI_COMPATIBLE_BASE_URL
          : providerId === "OPENAI_COMPATIBLE"
            ? this.config.OPENAI_COMPATIBLE_BASE_URL
            : undefined;
      return {
        provider: this.buildProvider(providerId, envKey, baseUrl),
        providerId,
        source: "environment",
        defaultModel: catalog.defaultModel,
        ...(baseUrl ? { baseUrl } : {}),
      };
    }

    throw new ServiceUnavailableException(
      `LLM provider ${providerId} is not configured (no organization credential and ${catalog.envApiKeyName} is unset) — connect a credential or set the environment variable. No output was fabricated.`,
    );
  }

  private buildProvider(providerId: LlmProviderId, apiKey: string, baseUrl?: string): LLMProvider {
    if (providerId === "CLAUDE") {
      return createLLMProvider({ provider: "anthropic", anthropicApiKey: apiKey, ...(baseUrl ? { anthropicBaseUrl: baseUrl } : {}) });
    }
    return createLLMProvider({
      provider: "openai-compatible",
      openAICompatibleApiKey: apiKey,
      openAICompatibleBaseUrl: baseUrl ?? (providerId === "OPENROUTER" ? "https://openrouter.ai/api/v1" : this.config.OPENAI_COMPATIBLE_BASE_URL),
    });
  }

  /** Stores an encrypted LLM credential for the organization (replaces any previous). */
  async connectProvider(
    organizationId: string,
    actorId: string,
    providerId: LlmProviderId,
    input: { apiKey: string; baseUrl?: string | undefined; model?: string | undefined; name?: string | undefined },
  ): Promise<{ providerId: LlmProviderId; source: "organization-credential"; integrationId: string }> {
    const catalog = LLM_PROVIDER_CATALOG.find((c) => c.id === providerId);
    if (!catalog) throw new ServiceUnavailableException(`Unknown LLM provider: ${providerId}`);
    const encrypted = encryptText(
      JSON.stringify({
        apiKey: input.apiKey,
        ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}),
        ...(input.model ? { model: input.model } : {}),
      }),
      this.config.ENCRYPTION_MASTER_KEY,
    );
    const existing = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findFirst({
        where: { type: PROVIDER_INTEGRATION_TYPE[providerId], deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      }),
    );
    const integrationId = await this.prisma.withOrganization(organizationId, actorId, async () => {
      if (existing) {
        await this.prisma.tenant.apiCredential.deleteMany({ where: { integrationId: existing.id } });
        await this.prisma.tenant.integration.update({
          where: { id: existing.id },
          data: { status: "PENDING", lastError: null, name: input.name ?? `LLM: ${catalog.displayName}` },
        });
        return existing.id;
      }
      const created = await this.prisma.tenant.integration.create({
        data: {
          organizationId,
          type: PROVIDER_INTEGRATION_TYPE[providerId],
          name: input.name ?? `LLM: ${catalog.displayName}`,
          config: { providerId },
          status: "PENDING",
        },
        select: { id: true },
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
    return { providerId, source: "organization-credential" as const, integrationId };
  }

  async disconnectProvider(organizationId: string, actorId: string, providerId: LlmProviderId): Promise<void> {
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      const integration = await this.prisma.tenant.integration.findFirst({
        where: { type: PROVIDER_INTEGRATION_TYPE[providerId], deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      if (!integration) return;
      await this.prisma.tenant.apiCredential.deleteMany({ where: { integrationId: integration.id } });
      await this.prisma.tenant.integration.delete({ where: { id: integration.id } });
    });
  }

  /** Provider catalog with per-organization configured/source status (never exposes keys). */
  async catalog(organizationId: string, actorId: string) {
    const providers = [];
    for (const entry of LLM_PROVIDER_CATALOG) {
      const stored = await this.findStoredPayload(organizationId, actorId, entry.id);
      const envConfigured = Boolean(this.envApiKey(entry.id));
      providers.push({
        id: entry.id,
        displayName: entry.displayName,
        description: entry.description,
        defaultModel: entry.defaultModel,
        suggestedModels: entry.suggestedModels,
        configured: Boolean(stored?.apiKey) || envConfigured,
        source: stored?.apiKey ? "organization-credential" : envConfigured ? "environment" : "unconfigured",
        envApiKeyName: entry.envApiKeyName,
      });
    }
    const anyConfigured = providers.some((p) => p.configured);
    return {
      providers,
      demo: !anyConfigured,
      ...(anyConfigured
        ? {}
        : {
            message:
              "No LLM provider is configured — agents will fail explicitly instead of fabricating output. Connect a credential (encrypted at rest) or set a provider API key in the server environment.",
          }),
    };
  }

  /** Live connectivity probe: one tiny real model call (explicit error when unconfigured). */
  async ping(organizationId: string, actorId: string, providerId: LlmProviderId, model?: string) {
    const resolved = await this.resolve(organizationId, actorId, providerId);
    const targetModel = model ?? resolved.defaultModel;
    const response = await chatWithTimeoutAndRetry(
      resolved.provider,
      {
        model: targetModel,
        messages: [{ role: "user", content: "Reply with the single word: pong" }],
        temperature: 0,
        maxTokens: 16,
      },
      { timeoutMs: 30_000, maxRetries: 1 },
    );
    return {
      provider: providerId,
      model: response.model,
      source: resolved.source,
      responseText: response.text.slice(0, 200),
      usage: response.usage,
      message: `Live call succeeded via ${resolved.provider.name} (${resolved.source}).`,
    };
  }
}
