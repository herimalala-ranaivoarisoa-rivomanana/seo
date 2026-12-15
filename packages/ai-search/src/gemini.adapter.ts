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
 * Google Gemini adapter with Google Search grounding (`google_search` tool).
 * POST /v1beta/models/{model}:generateContent with `x-goog-api-key` header.
 * Citations come from `groundingMetadata.groundingChunks[].web`.
 */
export class GeminiAdapter implements AiSearchProvider {
  readonly id = "GEMINI" as const;
  readonly displayName = "Google Gemini";
  readonly grounded = true as const;
  readonly defaultModel = "gemini-2.5-flash";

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
    const baseUrl = (this.credentials.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
    const response = await this.fetchFn(`${baseUrl}/models/${model}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": this.credentials.apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
      }),
      signal: AbortSignal.timeout(AI_SEARCH_TIMEOUT_MS),
    });
    const data = (await parseProviderJson(response, this.displayName)) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const candidate = data.candidates?.[0];
    const responseText = (candidate?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    const citations: AiCitation[] = [];
    (candidate?.groundingMetadata?.groundingChunks ?? []).forEach((chunk, index) => {
      if (chunk.web?.uri) {
        citations.push({
          url: chunk.web.uri,
          ...(chunk.web.title ? { title: chunk.web.title } : {}),
          position: index + 1,
        });
      }
    });
    return {
      provider: this.id,
      model,
      responseText,
      citations,
      grounded: true,
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount,
        outputTokens: data.usageMetadata?.candidatesTokenCount,
      },
    };
  }
}
