import type { ChatRequest, ChatResponse, LLMProvider } from "../types";
import { providerErrorMessage } from "./base";

export interface OpenAICompatibleConfig {
  baseUrl: string;
  apiKey: string;
}

/**
 * OpenAI-compatible chat completions client (OpenAI, OpenRouter, and any
 * compatible gateway). Uses plain `fetch` — no provider SDK lock-in.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name = "openai-compatible";

  constructor(private readonly config: OpenAICompatibleConfig) {}

  async chat(request: ChatRequest): Promise<ChatResponse> {
    if (!this.config.apiKey) {
      throw new Error("LLM provider API key is not configured (OPENAI_COMPATIBLE_API_KEY)");
    }
    const response = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        temperature: request.temperature ?? 0.2,
        max_tokens: request.maxTokens ?? 1024,
      }),
      ...(request.signal ? { signal: request.signal } : {}),
    });
    if (!response.ok) {
      throw new Error(providerErrorMessage(response.status, await response.text()));
    }
    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? "";
    return {
      text,
      model: data.model ?? request.model,
      provider: this.name,
      usage: {
        input: data.usage?.prompt_tokens ?? 0,
        output: data.usage?.completion_tokens ?? 0,
      },
    };
  }
}
