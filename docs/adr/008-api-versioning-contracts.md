# ADR-008: API Versioning, Contracts, Cursor Pagination & Correlation IDs

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Frontend, workers, and external MCP clients need type-safe API access. Large lists (crawl results, keywords, rankings) need consistent pagination. Distributed debugging requires traceability.

## Decision

- **Versioning**: `/api/v1` prefix; header `Accept: application/vnd.seo.v1+json`.
- **Contracts**: NestJS generates the OpenAPI 3.1 spec at build. `packages/validators` holds shared Zod schemas. `scripts/generate-types.sh` produces TypeScript types + TanStack Query hooks for the frontend and a typed client for workers. Breaking changes require a new major version.
- **Pagination**: Cursor-based (`cursor`, `limit`, `direction`) with unique sequential sort keys (`createdAt` + `id`) for all list endpoints; offset pagination only for exports.
- **Errors**: RFC 7807 Problem Details. **Idempotency**: `Idempotency-Key` header on mutating endpoints. **Webhooks**: `X-Webhook-Signature` (HMAC-SHA256), exponential-backoff retry.
- **Rate limiting**: Tier-based (Free 100/min, Starter 500/min, Professional 2000/min, Agency 5000/min).
- **Logging**: Pino structured JSON logs with a `requestId` generated at the API gateway, propagated to workers via job payload/headers; fields: `level`, `time`, `requestId`, `organizationId`, `userId`, `service`, `message`, `context`.

## Consequences

- Single source of truth for API contracts; compile-time detection of breaking changes
- Consistent pagination performance at any depth; natural infinite scroll
- End-to-end tracing and structured log aggregation (Loki/Datadog)
- Build pipeline complexity; OpenAPI spec must be versioned carefully
- Cursor pagination cannot jump to an arbitrary page (accepted trade-off)
