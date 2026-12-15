import type { ChatMessage, ChatRequest, ChatResponse, LLMProvider } from "../types";
import { providerErrorMessage } from "./base";

export interface AnthropicConfig {
  apiKey: string;
  baseUrl?: string;
  anthropicVersion?: string;
}

/** Anthropic Messages API client over plain `fetch`. */
export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";

  constructor(private readonly config: AnthropicConfig) {}

  async chat(request: ChatRequest): Promise<ChatResponse> {
    if (!this.config.apiKey) {
      throw new Error("LLM provider API key is not configured (ANTHROPIC_API_KEY)");
    }
    const system = request.messages
      .filter((m: ChatMessage) => m.role === "system")
      .map((m: ChatMessage) => m.content)
      .join("\n\n");
    const messages = request.messages
      .filter((m: ChatMessage) => m.role !== "system")
      .map((m: ChatMessage) => ({ role: m.role, content: m.content }));
    const baseUrl = (this.config.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.config.apiKey,
        "anthropic-version": this.config.anthropicVersion ?? "2023-06-01",
      },
      body: JSON.stringify({
        model: request.model,
        system: system || undefined,
        messages,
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
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = (data.content ?? [])
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    return {
      text,
      model: data.model ?? request.model,
      provider: this.name,
      usage: {
        input: data.usage?.input_tokens ?? 0,
        output: data.usage?.output_tokens ?? 0,
      },
    };
  }
}
