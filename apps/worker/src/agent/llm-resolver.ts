/** Worker-side LLM provider resolution (Module 6): organization encrypted
 * credentials first (ADR-009), environment fallbacks second, explicit
 * unconfigured error otherwise — agents never fabricate model output. */

import type { IntegrationType } from "@prisma/client";
import { decryptText } from "@seo/crypto";
import { createLLMProvider, type LLMProvider } from "@seo/llm";
import type { TenantPrismaClient } from "@seo/prisma";

export type WorkerLlmProviderId = "OPENROUTER" | "CLAUDE" | "OPENAI_COMPATIBLE";

export interface ResolvedWorkerLlm {
  provider: LLMProvider;
  providerId: WorkerLlmProviderId;
  source: "organization-credential" | "environment";
  model: string;
}

interface StoredLlmPayload {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

/** Typed provider → IntegrationType map (no string casts). */
const PROVIDER_INTEGRATION_TYPE: Record<WorkerLlmProviderId, IntegrationType> = {
  OPENROUTER: "OPENROUTER",
  CLAUDE: "CLAUDE",
  OPENAI_COMPATIBLE: "OPENAI_COMPATIBLE",
};

const DEFAULT_MODELS: Record<WorkerLlmProviderId, string> = {
  OPENROUTER: "nvidia/nemotron-3-ultra-550b-a55b:free",
  CLAUDE: "claude-sonnet-4-5",
  OPENAI_COMPATIBLE: "gpt-4o-mini",
};

function masterKey(): string {
  const key = process.env.ENCRYPTION_MASTER_KEY;
  if (!key) throw new Error("ENCRYPTION_MASTER_KEY is not configured in the worker");
  return key;
}

function envApiKey(providerId: WorkerLlmProviderId): string | undefined {
  if (providerId === "OPENROUTER") return process.env.OPENROUTER_API_KEY ?? process.env.OPENAI_COMPATIBLE_API_KEY;
  if (providerId === "CLAUDE") return process.env.ANTHROPIC_API_KEY;
  return process.env.OPENAI_COMPATIBLE_API_KEY;
}

function buildProvider(providerId: WorkerLlmProviderId, apiKey: string, baseUrl?: string): LLMProvider {
  if (providerId === "CLAUDE") {
    return createLLMProvider({ provider: "anthropic", anthropicApiKey: apiKey, ...(baseUrl ? { anthropicBaseUrl: baseUrl } : {}) });
  }
  return createLLMProvider({
    provider: "openai-compatible",
    openAICompatibleApiKey: apiKey,
    openAICompatibleBaseUrl:
      baseUrl ??
      (providerId === "OPENROUTER" ? "https://openrouter.ai/api/v1" : process.env.OPENAI_COMPATIBLE_BASE_URL ?? "https://api.openai.com/v1"),
  });
}

/** Resolves an LLM provider for an organization, honoring caller hints. */
export async function resolveWorkerLlm(
  tenant: TenantPrismaClient,
  args: { providerHint?: string | undefined; modelHint?: string | undefined },
): Promise<ResolvedWorkerLlm> {
  const order: WorkerLlmProviderId[] = args.providerHint
    ? [args.providerHint as WorkerLlmProviderId]
    : ["OPENROUTER", "CLAUDE", "OPENAI_COMPATIBLE"];

  for (const providerId of order) {
    const integration = await tenant.integration.findFirst({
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
    });
    const credential = integration?.credentials[0];
    if (credential) {
      try {
        const payload = JSON.parse(
          decryptText(
            { cipherText: credential.encryptedData, iv: credential.iv, authTag: credential.authTag },
            masterKey(),
          ),
        ) as StoredLlmPayload;
        if (payload.apiKey) {
          return {
            provider: buildProvider(providerId, payload.apiKey, payload.baseUrl),
            providerId,
            source: "organization-credential",
            model: args.modelHint ?? payload.model ?? DEFAULT_MODELS[providerId],
          };
        }
      } catch {
        // Corrupt/undecryptable credential: fall through to env, never fabricate.
      }
    }
    const envKey = envApiKey(providerId);
    if (envKey) {
      // OpenRouter with its own key talks to openrouter.ai; when only the
      // generic OpenAI-compatible key is set, honor the configured gateway URL.
      const envBaseUrl =
        providerId === "OPENROUTER"
          ? process.env.OPENROUTER_API_KEY
            ? "https://openrouter.ai/api/v1"
            : (process.env.OPENAI_COMPATIBLE_BASE_URL ?? "https://openrouter.ai/api/v1")
          : providerId === "OPENAI_COMPATIBLE"
            ? (process.env.OPENAI_COMPATIBLE_BASE_URL ?? "https://api.openai.com/v1")
            : undefined;
      return {
        provider: buildProvider(providerId, envKey, envBaseUrl),
        providerId,
        source: "environment",
        model: args.modelHint ?? DEFAULT_MODELS[providerId],
      };
    }
    if (args.providerHint) break;
  }

  throw new Error(
    "LLM provider not configured (no organization credential and no OPENROUTER_API_KEY / ANTHROPIC_API_KEY / OPENAI_COMPATIBLE_API_KEY in worker env) — connect a provider in Settings/AI or set an env key. No output was fabricated.",
  );
}
