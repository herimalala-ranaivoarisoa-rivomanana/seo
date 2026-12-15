import { GeminiAdapter } from "./gemini.adapter.js";
import { OpenAiSearchAdapter } from "./openai-search.adapter.js";
import { OpenRouterAdapter } from "./openrouter.adapter.js";
import { PerplexityAdapter } from "./perplexity.adapter.js";
import {
  AiSearchApiError,
  type AiFetchFn,
  type AiProviderId,
  type AiSearchProvider,
  type ProviderCredentials,
} from "./types.js";

export interface ProviderCatalogEntry {
  id: AiProviderId;
  displayName: string;
  grounded: true;
  defaultModel: string;
  description: string;
}

/** Static catalog of supported web-grounded AI search providers. */
export const AI_PROVIDER_CATALOG: ProviderCatalogEntry[] = [
  {
    id: "PERPLEXITY",
    displayName: "Perplexity",
    grounded: true,
    defaultModel: "sonar",
    description: "Perplexity Sonar with live web citations via the official API.",
  },
  {
    id: "GEMINI",
    displayName: "Google Gemini",
    grounded: true,
    defaultModel: "gemini-2.5-flash",
    description: "Gemini with the google_search grounding tool and web citations.",
  },
  {
    id: "OPENROUTER",
    displayName: "OpenRouter (web-grounded)",
    grounded: true,
    defaultModel: "openai/gpt-4o-mini:online",
    description: "OpenRouter `:online` model variants with web search and citations.",
  },
  {
    id: "OPENAI_CHAT",
    displayName: "ChatGPT Search (OpenAI)",
    grounded: true,
    defaultModel: "gpt-4o-search-preview",
    description: "OpenAI Responses API with the web_search_preview tool (ChatGPT Search surface).",
  },
];

export function getProviderCatalogEntry(id: string): ProviderCatalogEntry | undefined {
  return AI_PROVIDER_CATALOG.find((entry) => entry.id === id);
}

/** Maps an AiEngine DB value to the adapter provider id (OPENAI_CHAT → CHATGPT_SEARCH). */
export function providerIdToEngine(providerId: AiProviderId): string {
  return providerId === "OPENAI_CHAT" ? "CHATGPT_SEARCH" : providerId;
}

/** Creates a provider adapter by id with decrypted credentials. */
export function createAiSearchProvider(
  providerId: AiProviderId,
  credentials: ProviderCredentials,
  fetchFn?: AiFetchFn,
): AiSearchProvider {
  switch (providerId) {
    case "PERPLEXITY":
      return fetchFn ? new PerplexityAdapter(credentials, fetchFn) : new PerplexityAdapter(credentials);
    case "GEMINI":
      return fetchFn ? new GeminiAdapter(credentials, fetchFn) : new GeminiAdapter(credentials);
    case "OPENROUTER":
      return fetchFn ? new OpenRouterAdapter(credentials, fetchFn) : new OpenRouterAdapter(credentials);
    case "OPENAI_CHAT":
      return fetchFn ? new OpenAiSearchAdapter(credentials, fetchFn) : new OpenAiSearchAdapter(credentials);
    default:
      throw new AiSearchApiError(`Unsupported AI search provider: ${providerId as string}`);
  }
}
