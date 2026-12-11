# ADR-007: Prisma Client Extension + RBAC Guards

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

Multi-tenancy (ADR-002) and role-based access control (Owner, Admin, SEO Manager, Analyst, Viewer) must be enforced uniformly and testably across API and workers. SPEC.md requires strict TypeScript, RBAC guards, a global exception filter, and structured logs in NestJS.

## Decision

- **Tenancy**: Prisma `$extends` query component injects `organizationId` and filters `deletedAt: null` (see ADR-002). Organization context comes from the authenticated request (`X-Organization-ID` + JWT membership check) or from job payload in workers.
- **RBAC**: `Role`/`Permission` models with an implicit join table; `OrganizationMember.roleId` binds users to roles. NestJS `RbacGuard` checks `@RequirePermissions(...)` metadata against the caller's role permissions. Permission names follow `<resource>:<action>` (e.g. `project:create`, `crawl:execute`, `workflow:approve`).
- **Validation**: DTOs backed by shared Zod schemas (`packages/validators`) via a validation pipe; identical schemas validate MCP tool inputs/outputs.

## Consequences

- Single enforcement point for tenancy, soft delete, and audit logging
- Permission checks are declarative and unit-testable (SPEC §6)
- New roles/permissions require a seed/migration, not code changes to guards
- Guard must run before controllers; workers must assert `organizationId` from the job payload and never trust client-supplied values
