# ADR-003: Async Processing with BullMQ on Redis

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Crawls, audits, API syncs, AI agents, and workflows are long-running. HTTP timeouts unreliable.

## Decision

All long-running operations enqueued as BullMQ jobs. Workers process independently. Job metadata includes `organizationId`, `idempotencyKey`, `retry` config.

Queues: `crawl:page`, `crawl:session`, `audit:run`, `audit:page`, `sync:gsc`, `sync:ga4`, `sync:shopify`, `sync:wp`, `agent:execute`, `workflow:execute`, `report:generate`, `ai-visibility:check`.

## Consequences

- Horizontal scaling of workers per queue
- Built-in retry, backoff, dead-letter queue
- Progress tracking via job updates
- Idempotency keys prevent duplicate work
- Redis becomes critical infrastructure (HA required in prod)
- Job ordering not guaranteed without explicit dependencies
