import { PrismaClient } from "@prisma/client";
import {
  SOFT_DELETE_MODELS,
  TENANT_SCOPED_MODELS,
  TenantContextMissingError,
  TenantRecordNotFoundError,
  getTenantContext,
  type TenantContext,
} from "./tenant-context";

/**
 * Multi-tenant Prisma client extension (ADR-002 / ADR-007).
 *
 * Enforced whenever a tenant context is active (`runWithTenant`):
 * - Reads (`findMany`, `findFirst`, `count`, …) are scoped by `organizationId`
 *   and exclude soft-deleted rows where the model has `deletedAt`.
 * - Writes stamp `organizationId` from the context (client payloads cannot
 *   spoof another tenant).
 * - Single-record reads/writes post-check ownership and fail closed with
 *   `TenantRecordNotFoundError` on cross-tenant access (unique `where`
 *   clauses cannot carry the extra filter portably).
 * - `delete`/`deleteMany` on soft-delete models are rewritten to
 *   `deletedAt` stamps via the unextended base client; other models are
 *   ownership-checked before delegating to the original query.
 * - Mutations write an `AuditLog` row (best effort: audit failures are
 *   logged, never masking the primary operation result).
 *
 * Outside a tenant context (auth/global models, seed) operations pass
 * through unscoped — callers there must scope explicitly by user/membership.
 *
 * Implementation note: query extensions cannot change the Prisma operation
 * (e.g. delete → update), so soft-delete rewrites delegate to the captured
 * unextended base client with a pre-checked, explicitly scoped `where`.
 */
export function withTenantExtension(base: PrismaClient) {
  // Internal untyped access for dynamic model dispatch; public surface stays typed.
  const baseAny = base as unknown as Record<string, any>;

  function accessor(model: string): Record<string, any> {
    const key = model.charAt(0).toLowerCase() + model.slice(1);
    const delegate = baseAny[key] as Record<string, any> | undefined;
    if (!delegate) throw new Error(`Unknown Prisma model delegate for ${model}`);
    return delegate;
  }

  function requireContext(model: string, operation: string): TenantContext {
    const ctx = getTenantContext();
    if (!ctx) throw new TenantContextMissingError(model, operation);
    return ctx;
  }

  function injectWhere(args: Record<string, any>, model: string, ctx: TenantContext): void {
    const where: Record<string, any> = (args.where ??= {});
    where.organizationId = ctx.organizationId;
    if (SOFT_DELETE_MODELS.has(model) && where.deletedAt === undefined) {
      where.deletedAt = null;
    }
  }

  function injectCreateData(data: Record<string, any>, ctx: TenantContext): void {
    data.organizationId = ctx.organizationId;
  }

  function assertOwnedRecord(model: string, record: unknown, ctx: TenantContext): void {
    if (record === null || typeof record !== "object") return;
    const row = record as Record<string, unknown>;
    if (row.organizationId !== ctx.organizationId) {
      throw new TenantRecordNotFoundError(model);
    }
    if (SOFT_DELETE_MODELS.has(model) && row.deletedAt != null) {
      throw new TenantRecordNotFoundError(model);
    }
  }

  async function fetchOwnedByUniqueWhere(
    model: string,
    where: Record<string, any>,
    ctx: TenantContext,
  ): Promise<Record<string, unknown> | null> {
    const record = (await accessor(model).findUnique({ where })) as Record<string, unknown> | null;
    if (record !== null) assertOwnedRecord(model, record, ctx);
    return record;
  }

  async function writeAudit(
    ctx: TenantContext,
    model: string,
    operation: string,
    result: unknown,
  ): Promise<void> {
    if (model === "AuditLog") return;
    try {
      const entityId =
        result !== null && typeof result === "object" && "id" in (result as Record<string, unknown>)
          ? String((result as Record<string, unknown>).id)
          : "multiple";
      await baseAny.auditLog.create({
        data: {
          organizationId: ctx.organizationId,
          actorId: ctx.actorId ?? null,
          action: operation.toUpperCase(),
          entity: model,
          entityId,
          diff: { result: result ?? null },
          metadata: { operation: `${model}.${operation}` },
        },
      });
    } catch (error) {
      console.error(`[prisma-tenant] audit write failed for ${model}.${operation}`, error);
    }
  }

  return base.$extends({
    name: "tenant-isolation",
    query: {
      $allModels: {
        async findMany({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "findMany");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async findFirst({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "findFirst");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async findFirstOrThrow({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "findFirstOrThrow");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async findUnique({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "findUnique");
          const result = await query(args);
          assertOwnedRecord(model, result, ctx);
          return result;
        },
        async findUniqueOrThrow({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "findUniqueOrThrow");
          const result = await query(args);
          assertOwnedRecord(model, result, ctx);
          return result;
        },
        async count({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "count");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async aggregate({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "aggregate");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async groupBy({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "groupBy");
          injectWhere(args as Record<string, any>, model, ctx);
          return query(args);
        },
        async create({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "create");
          injectCreateData((args as Record<string, any>).data as Record<string, any>, ctx);
          const result = await query(args);
          await writeAudit(ctx, model, "create", result);
          return result;
        },
        async createMany({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "createMany");
          const a = args as Record<string, any>;
          if (Array.isArray(a.data)) {
            for (const row of a.data as Array<Record<string, any>>) injectCreateData(row, ctx);
          } else if (a.data && typeof a.data === "object") {
            injectCreateData(a.data as Record<string, any>, ctx);
          }
          const result = await query(args);
          await writeAudit(ctx, model, "createMany", result);
          return result;
        },
        async update({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "update");
          const a = args as Record<string, any>;
          await fetchOwnedByUniqueWhere(model, a.where as Record<string, any>, ctx);
          const result = await query(args);
          assertOwnedRecord(model, result, ctx);
          await writeAudit(ctx, model, "update", result);
          return result;
        },
        async updateMany({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "updateMany");
          injectWhere(args as Record<string, any>, model, ctx);
          const result = await query(args);
          await writeAudit(ctx, model, "updateMany", result);
          return result;
        },
        async upsert({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "upsert");
          const a = args as Record<string, any>;
          await fetchOwnedByUniqueWhere(model, a.where as Record<string, any>, ctx);
          injectCreateData(a.create as Record<string, any>, ctx);
          const result = await query(args);
          assertOwnedRecord(model, result, ctx);
          await writeAudit(ctx, model, "upsert", result);
          return result;
        },
        async delete({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "delete");
          const a = args as Record<string, any>;
          await fetchOwnedByUniqueWhere(model, a.where as Record<string, any>, ctx);
          if (SOFT_DELETE_MODELS.has(model)) {
            const result = await accessor(model).update({
              where: a.where,
              data: { deletedAt: new Date() },
            });
            await writeAudit(ctx, model, "delete", result);
            return result;
          }
          const result = await query(args);
          await writeAudit(ctx, model, "delete", result);
          return result;
        },
        async deleteMany({ model, args, query }) {
          if (!TENANT_SCOPED_MODELS.has(model)) return query(args);
          const ctx = requireContext(model, "deleteMany");
          const a = args as Record<string, any>;
          injectWhere(a, model, ctx);
          if (SOFT_DELETE_MODELS.has(model)) {
            const result = await accessor(model).updateMany({
              where: a.where,
              data: { deletedAt: new Date() },
            });
            await writeAudit(ctx, model, "deleteMany", result);
            return result;
          }
          const result = await query(args);
          await writeAudit(ctx, model, "deleteMany", result);
          return result;
        },
      },
    },
  });
}

export type TenantPrismaClient = ReturnType<typeof withTenantExtension>;

/** Creates an unextended client (global models, seed, auth flows). */
export function createBasePrismaClient(): PrismaClient {
  return new PrismaClient();
}

/** Creates the tenant-enforcing extended client used by services/workers. */
export function createTenantPrismaClient(base: PrismaClient = new PrismaClient()): TenantPrismaClient {
  return withTenantExtension(base);
}

export { PrismaClient };
