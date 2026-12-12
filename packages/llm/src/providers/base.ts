import type { LLMProvider } from "../types";

export type { LLMProvider };

/** Extracts a readable message from a non-2xx provider response body. */
export function providerErrorMessage(status: number, body: string): string {
  const snippet = body.replace(/\s+/g, " ").slice(0, 300);
  return `LLM provider request failed (HTTP ${status}): ${snippet}`;
}
