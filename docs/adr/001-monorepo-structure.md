# ADR-001: Monorepo Structure with Turborepo

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Need to share code (types, validators, UI components, Prisma client) across frontend, backend, and multiple workers while maintaining independent deployment.

## Decision

Use Turborepo with pnpm workspaces. Shared packages in `packages/`, deployable apps in `apps/`.

## Consequences

- Single source of truth for types/schemas
- Atomic commits across packages
- Independent build/deploy per app
- Requires disciplined package versioning
- CI complexity for affected-project detection (mitigated by Turborepo caching/filtering)
