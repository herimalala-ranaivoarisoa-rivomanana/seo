# ADR-004: LLM Abstraction Layer with Provider-Agnostic Interface

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Need to support multiple LLM providers (OpenRouter, Anthropic, OpenAI) and swap without business logic changes. Must protect against prompt injection from crawled content.

## Decision

Create `@seo/llm` package (`packages/llm/`) with a `LLMProvider` interface. A factory selects the provider based on config. All prompts pass through a `PromptSanitizer` that strips/escapes user-controlled input (crawled HTML/text is treated as data, never instructions).

## Consequences

- Single integration point for all AI features
- Prompt injection mitigation centralized
- Cost tracking per provider/model (see `AgentExecution.tokensUsed` / `costUsd`)
- Easy to add new providers
- Must maintain parity across provider capabilities
- Streaming responses require abstraction
