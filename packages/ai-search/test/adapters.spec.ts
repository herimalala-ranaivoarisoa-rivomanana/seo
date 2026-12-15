import { describe, expect, it } from "vitest";
import {
  AiSearchRateLimitedError,
  GeminiAdapter,
  OpenAiSearchAdapter,
  OpenRouterAdapter,
  PerplexityAdapter,
  createAiSearchProvider,
  type AiFetchFn,
} from "../src/index.js";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const normalized = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => normalized.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe("PerplexityAdapter", () => {
  it("parses answer + citations", async () => {
    const fetchFn: AiFetchFn = async (url, init) => {
      expect(url).toContain("/chat/completions");
      expect(init?.headers?.authorization).toBe("Bearer pplx-key");
      return jsonResponse(200, {
        choices: [{ message: { content: "Acme is a widget maker [1]." } }],
        citations: ["https://acme.example.com/widget", "https://news.example.com/story"],
        usage: { prompt_tokens: 12, completion_tokens: 34 },
      });
    };
    const adapter = new PerplexityAdapter({ apiKey: "pplx-key" }, fetchFn);
    const result = await adapter.search("What is Acme?");
    expect(result.grounded).toBe(true);
    expect(result.responseText).toContain("Acme is a widget maker");
    expect(result.citations).toEqual([
      { url: "https://acme.example.com/widget", position: 1 },
      { url: "https://news.example.com/story", position: 2 },
    ]);
    expect(adapter.isConfigured()).toBe(true);
  });

  it("throws RateLimited on 429 and unconfigured without a key", async () => {
    const limited = new PerplexityAdapter({ apiKey: "k" }, async () => jsonResponse(429, {}, { "retry-after": "3" }));
    await expect(limited.search("x")).rejects.toBeInstanceOf(AiSearchRateLimitedError);
    const empty = new PerplexityAdapter({ apiKey: "" }, async () => jsonResponse(200, {}));
    expect(empty.isConfigured()).toBe(false);
    await expect(empty.search("x")).rejects.toThrow("not configured");
  });
});

describe("GeminiAdapter", () => {
  it("sends google_search tool and parses grounding chunks", async () => {
    let capturedBody = "";
    const fetchFn: AiFetchFn = async (_url, init) => {
      capturedBody = init?.body ?? "";
      return jsonResponse(200, {
        candidates: [
          {
            content: { parts: [{ text: "Gemini answer with sources." }] },
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: "https://acme.example.com/", title: "Acme" } },
                { web: { uri: "https://blog.example.com/post", title: "Blog" } },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 21 },
      });
    };
    const adapter = new GeminiAdapter({ apiKey: "g-key" }, fetchFn);
    const result = await adapter.search("Best widget?");
    expect(result.responseText).toBe("Gemini answer with sources.");
    expect(result.citations[0]?.url).toBe("https://acme.example.com/");
    expect(result.citations[0]?.title).toBe("Acme");
    expect(JSON.parse(capturedBody)).toMatchObject({ tools: [{ google_search: {} }] });
  });
});

describe("OpenRouterAdapter", () => {
  it("handles string citations from :online models", async () => {
    const fetchFn: AiFetchFn = async () =>
      jsonResponse(200, {
        choices: [{ message: { content: "Routed answer", citations: ["https://a.example.com"] } }],
        citations: [{ url: "https://b.example.com", title: "B Site" }],
      });
    const adapter = new OpenRouterAdapter({ apiKey: "or-key" }, fetchFn);
    const result = await adapter.search("q");
    expect(result.model).toContain(":online");
    expect(result.citations).toEqual([
      { url: "https://b.example.com", title: "B Site", position: 1 },
    ]);
  });
});

describe("OpenAiSearchAdapter", () => {
  it("parses Responses API output_text and url_citation annotations", async () => {
    const fetchFn: AiFetchFn = async (_url, init) => {
      expect(JSON.parse(init?.body ?? "{}")).toMatchObject({ tools: [{ type: "web_search_preview" }] });
      return jsonResponse(200, {
        model: "gpt-4o-search-preview-2025",
        output: [
          {
            content: [
              {
                type: "output_text",
                text: "ChatGPT Search answer.",
                annotations: [
                  { type: "url_citation", url: "https://acme.example.com/pricing", title: "Acme Pricing" },
                  { type: "other", url: "https://ignored.example.com" },
                ],
              },
            ],
          },
        ],
        usage: { input_tokens: 40, output_tokens: 80 },
      });
    };
    const adapter = new OpenAiSearchAdapter({ apiKey: "sk-test" }, fetchFn);
    const result = await adapter.search("Acme pricing?");
    expect(result.responseText).toBe("ChatGPT Search answer.");
    expect(result.citations).toEqual([{ url: "https://acme.example.com/pricing", title: "Acme Pricing", position: 1 }]);
  });
});

describe("registry", () => {
  it("creates providers by id and rejects unknown ids", () => {
    expect(createAiSearchProvider("PERPLEXITY", { apiKey: "k" }).grounded).toBe(true);
    expect(createAiSearchProvider("GEMINI", { apiKey: "k" }).id).toBe("GEMINI");
    expect(() => createAiSearchProvider("UNKNOWN" as never, { apiKey: "k" })).toThrow("Unsupported");
  });
});
