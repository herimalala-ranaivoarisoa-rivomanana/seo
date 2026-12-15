import {
  AI_SEARCH_TIMEOUT_MS,
  assertConfigured,
  defaultAiFetchFn,
  parseProviderJson,
  type AiFetchFn,
  type AiSearchProvider,
  type AiSearchResult,
  type ProviderCredentials,
} from "./types.js";

/**
 * Perplexity API adapter (web-grounded Sonar models).
 * POST /chat/completions with a user message; response carries
 * `choices[0].message.content` and a top-level `citations` URL array.
 */
export class PerplexityAdapter implements AiSearchProvider {
  readonly id = "PERPLEXITY" as const;
  readonly displayName = "Perplexity";
  readonly grounded = true as const;
  readonly defaultModel = "sonar";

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
    const baseUrl = (this.credentials.baseUrl ?? "https://api.perplexity.ai").replace(/\/$/, "");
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
      choices?: Array<{ message?: { content?: string } }>;
      citations?: Array<string | { url?: string; title?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const responseText = data.choices?.[0]?.message?.content ?? "";
    const citations = (data.citations ?? [])
      .map((citation, index) =>
        typeof citation === "string"
          ? { url: citation, position: index + 1 }
          : citation.url
            ? { url: citation.url, ...(citation.title ? { title: citation.title } : {}), position: index + 1 }
            : null,
      )
      .filter((c): c is NonNullable<typeof c> => c !== null);
    return {
      provider: this.id,
      model,
      responseText,
      citations,
      grounded: true,
      usage: {
        inputTokens: data.usage?.prompt_tokens,
        outputTokens: data.usage?.completion_tokens,
      },
    };
  }
}
