import type {
  ChatRequest,
  ChatResponse,
  LLMProvider,
  StructuredChatRequest,
  StructuredChatResponse,
} from "./types.js";
import {
  LLMTimeoutError,
  LLMTransientError,
  LLMValidationError,
} from "./types.js";

/** Extracts the first JSON object/array substring from model output, tolerating
 * markdown code fences and surrounding prose. */
export function extractJson(text: string): string {
  const cleaned = text.replace(/```json\s*/gi, "").replace(/```\s*$/gi, "").trim();
  const start = cleaned.indexOf("{");
  const startArray = cleaned.indexOf("[");
  let candidate = cleaned;
  if (startArray !== -1 && (start === -1 || startArray < start)) {
    candidate = cleaned.slice(startArray);
  } else if (start !== -1) {
    candidate = cleaned.slice(start);
  }
  if (candidate.length === 0) return candidate;
  const opened = candidate.charAt(0);
  const closed = opened === "{" ? "}" : "]";
  const braceStack: string[] = [];
  let end = -1;
  for (let i = 0; i < candidate.length; i++) {
    const ch = candidate.charAt(i);
    if (ch === '"') {
      let j = i + 1;
      while (j < candidate.length) {
        const cj = candidate.charAt(j);
        if (cj === "\\") j += 2;
        else if (cj === '"') { i = j; break; }
        else j += 1;
      }
      continue;
    }
    if (ch === opened) braceStack.push(ch);
    else if (ch === closed) {
      braceStack.pop();
      if (braceStack.length === 0) { end = i; break; }
    }
  }
  if (end === -1) return candidate;
  return candidate.slice(0, end + 1);
}

/** Parses a Retry-After seconds hint from an error message, if present. */
function parseRetryAfter(message: string): number | null {
  const match = /retry.?after.?:\s*(\d+)/i.exec(message);
  if (!match) return null;
  const seconds = Number.parseInt(match[1] ?? "", 10);
  return Number.isFinite(seconds) ? seconds * 1000 : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Runs an LLM chat call with a guaranteed deadline (Promise.race, so the budget
 * holds even if a provider ignores the abort signal) and exponential backoff on
 * transient errors (429/5xx). Timeouts are not retried — the budget is spent. */
export async function chatWithTimeoutAndRetry(
  provider: LLMProvider,
  request: ChatRequest,
  options: { timeoutMs?: number | null; maxRetries?: number },
): Promise<ChatResponse> {
  const maxRetries = options.maxRetries ?? 2;
  const timeoutMs = options.timeoutMs ?? null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    request.signal?.addEventListener("abort", onParentAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const call = provider.chat({ ...request, signal: controller.signal });
      if (timeoutMs === null) {
        return await call;
      }
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new LLMTimeoutError(request.model, timeoutMs));
        }, timeoutMs);
      });
      return await Promise.race([call, timeoutPromise]);
    } catch (error) {
      lastError = error;
      if (error instanceof LLMTimeoutError) throw error;
      if (request.signal?.aborted) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const isTransient =
        /429|rate.?limit/i.test(message) ||
        /5\d\d|server error|unavailable/i.test(message) ||
        error instanceof LLMTransientError;
      if (!isTransient || attempt === maxRetries) throw error;
      const retryAfter = parseRetryAfter(message);
      const backoff = Math.min(1_000 * 2 ** attempt, 10_000) + (retryAfter ?? 0);
      await sleep(backoff);
    } finally {
      if (timer) clearTimeout(timer);
      request.signal?.removeEventListener("abort", onParentAbort);
    }
  }
  throw lastError;
}

/** Structured output: calls the provider, extracts JSON, validates against the
 * Zod schema, and retries (with a correction hint) on validation failure.
 * Never returns invalid data — throws LLMValidationError after retries. */
export async function chatStructured<T extends Record<string, unknown>>(
  provider: LLMProvider,
  request: StructuredChatRequest<T>,
  options: { timeoutMs?: number | null; maxRetries?: number } = {},
): Promise<StructuredChatResponse<T>> {
  const { schema } = request;
  const maxRetries = options.maxRetries ?? 2;
  const timeoutMs = options.timeoutMs ?? null;
  let lastValidationError: LLMValidationError | null = null;
  let correctionHint: string | undefined;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const augmented: StructuredChatRequest<T> = {
      ...request,
      ...(correctionHint ? { messages: [...request.messages, { role: "user", content: correctionHint }] } : {}),
    };
    const response = await chatWithTimeoutAndRetry(provider, augmented, { timeoutMs, maxRetries: 0 });
    const jsonText = extractJson(response.text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (error) {
      lastValidationError = new LLMValidationError(
        [`JSON parse failed: ${error instanceof Error ? error.message : String(error)}`],
        response.text,
      );
      correctionHint = "Return only a single raw JSON object matching the schema, no markdown fences or prose.";
      continue;
    }
    const result = schema.safeParse(parsed);
    if (result.success) {
      return { ...response, data: result.data as T };
    }
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    lastValidationError = new LLMValidationError(issues, response.text);
    correctionHint = `The previous JSON was invalid. Fix these errors: ${issues.join("; ")}. Return only valid JSON matching the schema.`;
  }
  throw lastValidationError ?? new LLMValidationError(["unknown validation failure"], "");
}
