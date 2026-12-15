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
  /** Abort signal to cancel an in-flight request (timeout / retry budget). */
  signal?: AbortSignal;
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

/** LLM call options shared across providers and callers. */
export interface LLMCallOptions {
  model: string;
  temperature?: number;
  maxTokens?: number;
  /** Hard deadline in milliseconds; rejected with LLMTimeoutError when exceeded. */
  timeoutMs?: number;
  /** Maximum retries on transient failures (429/5xx). Default 2. */
  maxRetries?: number;
}

/** Minimal structural schema interface compatible with any Zod version (3 or 4):
 * callers pass their own `z.object(...)` schema; the runtime here only needs
 * `safeParse` with `path`/`message` issues. */
export interface StructuredSchema<T = Record<string, unknown>> {
  safeParse(
    data: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

/** Structured output request: validates the model's JSON against a schema. */
export interface StructuredChatRequest<T extends Record<string, unknown>> extends ChatRequest {
  schema: StructuredSchema<T>;
}

/** Structured output response with parsed, schema-validated data. */
export interface StructuredChatResponse<T extends Record<string, unknown>> extends ChatResponse {
  data: T;
}

/** Cost estimate for a single call, derived from token usage + model pricing. */
export interface CallCost {
  inputTokens: number;
  outputTokens: number;
  inputCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
  model: string;
  provider: string;
}

/** Per-provider pricing (USD per 1M tokens). OpenRouter/Nemotron examples are public list prices. */
export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
}

/** Aggregated accounting across many calls (persisted on AgentExecution.tokensUsed). */
export interface TokenAccounting {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  calls: number;
  byModel: Record<string, { calls: number; inputTokens: number; outputTokens: number; costUsd: number }>;
}

/** Known model pricing used for cost accounting. Unknown models fall back to a
 * conservative default so accounting is never silent. */
export const DEFAULT_MODEL_PRICING: ModelPricing = { inputPerMillion: 0.50, outputPerMillion: 1.50 };

/** OpenRouter / Nemotron family pricing (public list prices, USD per 1M tokens). */
export const OPENROUTER_MODEL_PRICING: Record<string, ModelPricing> = {
  "nvidia/nemotron-3-ultra-550b-a55b:free": { inputPerMillion: 0.0, outputPerMillion: 0.0 },
  "nvidia/nemotron-3.5-super-vl:free": { inputPerMillion: 0.0, outputPerMillion: 0.0 },
  "nvidia/nemotron-3.5-lightning:free": { inputPerMillion: 0.0, outputPerMillion: 0.0 },
};

/** Error thrown when a call exceeds its timeoutMs budget. */
export class LLMTimeoutError extends Error {
  constructor(model: string, timeoutMs: number) {
    super(`LLM request timed out after ${timeoutMs} ms (model=${model})`);
    this.name = "LLMTimeoutError";
  }
}

/** Error thrown when structured output fails validation after all retries. */
export class LLMValidationError extends Error {
  constructor(public readonly schemaErrors: string[], public readonly rawText: string) {
    super(`LLM structured output failed schema validation after retries: ${schemaErrors.join("; ")}`);
    this.name = "LLMValidationError";
  }
}

/** Transient provider errors (429 rate limit, 5xx) that warrant a retry. */
export class LLMTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LLMTransientError";
  }
}

/** Resolves pricing for a model; falls back to DEFAULT_MODEL_PRICING. */
export function modelPricingFor(model: string): ModelPricing {
  return OPENROUTER_MODEL_PRICING[model] ?? DEFAULT_MODEL_PRICING;
}

/** Computes cost from usage + pricing. */
export function computeCost(usage: TokenUsage, pricing: ModelPricing): CallCost {
  const inputTokens = usage.input ?? 0;
  const outputTokens = usage.output ?? 0;
  const inputCostUsd = (inputTokens / 1_000_000) * pricing.inputPerMillion;
  const outputCostUsd = (outputTokens / 1_000_000) * pricing.outputPerMillion;
  return {
    inputTokens,
    outputTokens,
    inputCostUsd,
    outputCostUsd,
    totalCostUsd: inputCostUsd + outputCostUsd,
    model: "unknown",
    provider: "unknown",
  };
}

/** Merges one call's accounting into an aggregate TokenAccounting. */
export function mergeAccounting(
  aggregate: TokenAccounting,
  usage: TokenUsage,
  cost: CallCost,
): TokenAccounting {
  const inputTokens = aggregate.inputTokens + usage.input;
  const outputTokens = aggregate.outputTokens + usage.output;
  const totalCostUsd = aggregate.totalCostUsd + cost.totalCostUsd;
  const byModelKey = cost.model;
  const byModel = { ...aggregate.byModel };
  const current = byModel[byModelKey] ?? { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  byModel[byModelKey] = {
    calls: current.calls + 1,
    inputTokens: current.inputTokens + usage.input,
    outputTokens: current.outputTokens + usage.output,
    costUsd: current.costUsd + cost.totalCostUsd,
  };
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    totalCostUsd,
    calls: aggregate.calls + 1,
    byModel,
  };
}

/** Creates an empty TokenAccounting aggregate. */
export function emptyAccounting(): TokenAccounting {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalCostUsd: 0, calls: 0, byModel: {} };
}
