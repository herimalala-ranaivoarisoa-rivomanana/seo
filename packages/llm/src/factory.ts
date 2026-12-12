import { AnthropicProvider } from "./providers/anthropic";
import { OpenAICompatibleProvider } from "./providers/openai";
import type { LLMProvider } from "./types";

export interface LLMFactoryConfig {
  provider?: "openai-compatible" | "anthropic";
  openAICompatibleBaseUrl?: string;
  openAICompatibleApiKey?: string;
  anthropicApiKey?: string;
  anthropicBaseUrl?: string;
}

/**
 * Selects a provider from configuration. Throws an explicit error when the
 * selected provider has no API key — agents must surface a disconnected
 * state instead of fabricating output (SPEC.md §2).
 */
export function createLLMProvider(config: LLMFactoryConfig): LLMProvider {
  const provider = config.provider ?? "openai-compatible";
  if (provider === "anthropic") {
    if (!config.anthropicApiKey) {
      throw new Error("LLM provider 'anthropic' selected but ANTHROPIC_API_KEY is not configured");
    }
    return new AnthropicProvider({
      apiKey: config.anthropicApiKey,
      ...(config.anthropicBaseUrl ? { baseUrl: config.anthropicBaseUrl } : {}),
    });
  }
  if (!config.openAICompatibleApiKey) {
    throw new Error("LLM provider 'openai-compatible' selected but OPENAI_COMPATIBLE_API_KEY is not configured");
  }
  return new OpenAICompatibleProvider({
    baseUrl: config.openAICompatibleBaseUrl ?? "https://openrouter.ai/api/v1",
    apiKey: config.openAICompatibleApiKey,
  });
}
