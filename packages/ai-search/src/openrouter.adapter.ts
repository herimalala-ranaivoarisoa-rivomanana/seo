import {
  AI_SEARCH_TIMEOUT_MS,
  assertConfigured,
  defaultAiFetchFn,
  parseProviderJson,
  type AiCitation,
  type AiFetchFn,
  type AiSearchProvider,
  type AiSearchResult,
  type ProviderCredentials,
} from "./types.js";

/**
 * OpenRouter adapter using web-grounded (`:online`) model variants.
 * POST /chat/completions (OpenAI-compatible). Citations are read from the
 * top-level `citations` array or `choices[0].message.citations` depending
 * on the underlying model — both shapes are handled defensively.
 */
export class OpenRouterAdapter implements AiSearchProvider {
  readonly id = "OPENROUTER" as const;
  readonly displayName = "OpenRouter (web-grounded)";
  readonly grounded = true as const;
  readonly defaultModel = "openai/gpt-4o-mini:online";

  constructor(
    private readonly credentials: ProviderCredentials,
    private readonly fetchFn: AiFetchFn = defaultAiFetchFn,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.credentials.apiKey?.trim());
  }

  async search(prompt: string): Promise<AiSearchResult> {
    assertConfigured(this.displayName, this.credentials.apiKey);
    const model = this.credentials.model ?? this.defaultModel;
    const baseUrl = (this.credentials.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/$/, "");
    const response = await this.fetchFn(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.credentials.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(AI_SEARCH_TIMEOUT_MS),
    });
    const data = (await parseProviderJson(response, this.displayName)) as {
      choices?: Array<{ message?: { content?: string; citations?: unknown } }>;
      citations?: unknown;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const message = data.choices?.[0]?.message;
    const rawCitations = (data.citations ?? message?.citations) as unknown;
    const citations: AiCitation[] = [];
    if (Array.isArray(rawCitations)) {
      rawCitations.forEach((citation, index) => {
        if (typeof citation === "string") {
          citations.push({ url: citation, position: index + 1 });
        } else if (citation !== null && typeof citation === "object") {
          const record = citation as { url?: string; title?: string; snippet?: string };
          if (record.url) {
            citations.push({
              url: record.url,
              ...(record.title ? { title: record.title } : {}),
              ...(record.snippet ? { snippet: record.snippet } : {}),
              position: index + 1,
            });
          }
        }
      });
    }
    return {
      provider: this.id,
      model,
      responseText: message?.content ?? "",
      citations,
      grounded: true,
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
      },
    };
  }
}
