/** Provider-agnostic LLM contract (ADR-004). */

export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  /** Model identifier for the selected provider. */
  model: string;
  temperature?: number;
  maxTokens?: number;
}

export interface TokenUsage {
  input: number;
  output: number;
  cached?: number;
  reasoning?: number;
}

export interface ChatResponse {
  text: string;
  model: string;
  provider: string;
  usage: TokenUsage;
}

/** Every provider implements this interface; agents never call provider SDKs directly. */
export interface LLMProvider {
  readonly name: string;
  chat(request: ChatRequest): Promise<ChatResponse>;
}
