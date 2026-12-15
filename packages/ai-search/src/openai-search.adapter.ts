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
 * OpenAI ChatGPT Search adapter via the Responses API `web_search_preview`
 * tool (the authorized ChatGPT Search surface — no scraping).
 * POST /v1/responses { model, tools:[{type:"web_search_preview"}], input }.
 * Citations are read from `url_citation` annotations on output content.
 */
export class OpenAiSearchAdapter implements AiSearchProvider {
  readonly id = "OPENAI_CHAT" as const;
  readonly displayName = "ChatGPT Search (OpenAI)";
  readonly grounded = true as const;
  readonly defaultModel = "gpt-4o-search-preview";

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
    const baseUrl = (this.credentials.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    const response = await this.fetchFn(`${baseUrl}/responses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.credentials.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        tools: [{ type: "web_search_preview" }],
        input: prompt,
      }),
      signal: AbortSignal.timeout(AI_SEARCH_TIMEOUT_MS),
    });
    const data = (await parseProviderJson(response, this.displayName)) as {
      output_text?: string;
      model?: string;
      output?: Array<{
        content?: Array<{
          type?: string;
          text?: string;
          annotations?: Array<{ type?: string; url?: string; title?: string }>;
        }>;
      }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const texts: string[] = [];
    const citations: AiCitation[] = [];
    for (const item of data.output ?? []) {
      for (const content of item.content ?? []) {
        if (content.text) texts.push(content.text);
        for (const annotation of content.annotations ?? []) {
          if (annotation.type === "url_citation" && annotation.url) {
            citations.push({
              url: annotation.url,
              ...(annotation.title ? { title: annotation.title } : {}),
              position: citations.length + 1,
            });
          }
        }
      }
    }
    return {
      provider: this.id,
      model: data.model ?? model,
      responseText: data.output_text ?? texts.join(""),
      citations,
      grounded: true,
      usage: {
        inputTokens: data.usage?.input_tokens,
        outputTokens: data.usage?.output_tokens,
      },
    };
  }
}
