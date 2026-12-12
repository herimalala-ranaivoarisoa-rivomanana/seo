import { afterAll, describe, expect, it } from "vitest";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  TenantContextMissingError,
  TenantRecordNotFoundError,
} from "../src/index";

/**
 * Multi-tenant isolation integration tests (ADR-002).
 * Requires a migrated DATABASE_URL; skipped otherwise (unit CI without DB).
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("Prisma tenant extension (organizationId isolation)", () => {
  const base = createBasePrismaClient();
  const tenant = createTenantPrismaClient(createBasePrismaClient());
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let orgA = "";
  let orgB = "";
  let projectA = "";

  afterAll(async () => {
    await base.$disconnect();
    await (tenant as unknown as { $disconnect: () => Promise<void> }).$disconnect();
  });

  it("scopes creates and reads to the active organization", async () => {
    const a = await base.organization.create({ data: { name: `Org A ${suffix}`, slug: `org-a-${suffix}` } });
    const b = await base.organization.create({ data: { name: `Org B ${suffix}`, slug: `org-b-${suffix}` } });
    orgA = a.id;
    orgB = b.id;

    const created = await runWithTenant({ organizationId: orgA, actorId: null }, async () =>
      tenant.project.create({ data: { name: `Project A ${suffix}`, organizationId: "spoofed-org-id" } }),
    );
    projectA = created.id;
    // Client-supplied organizationId is overwritten by the context.
    expect(created.organizationId).toBe(orgA);

    const listA = await runWithTenant({ organizationId: orgA }, async () =>
      tenant.project.findMany({ where: { name: `Project A ${suffix}` } }),
    );
    expect(listA.map((p) => p.id)).toEqual([projectA]);

    const listB = await runWithTenant({ organizationId: orgB }, async () =>
      tenant.project.findMany({ where: { name: `Project A ${suffix}` } }),
    );
    expect(listB).toHaveLength(0);
  });

  it("fails closed on cross-tenant single-record access", async () => {
    await expect(
      runWithTenant({ organizationId: orgB }, async () => tenant.project.findUnique({ where: { id: projectA } })),
    ).rejects.toBeInstanceOf(TenantRecordNotFoundError);
  });

  it("requires a tenant context for scoped models", async () => {
    await expect(tenant.project.findMany()).rejects.toBeInstanceOf(TenantContextMissingError);
  });

  it("soft-deletes instead of hard-deleting and hides the row afterwards", async () => {
    const deleted: { deletedAt: Date | null } = await runWithTenant({ organizationId: orgA }, async () =>
      tenant.project.delete({ where: { id: projectA } }),
    );
    expect(deleted.deletedAt).toBeInstanceOf(Date);

    const raw = await base.project.findUnique({ where: { id: projectA } });
    expect(raw?.deletedAt).toBeInstanceOf(Date);

    const visible = await runWithTenant({ organizationId: orgA }, async () =>
      tenant.project.findMany({ where: { name: `Project A ${suffix}` } }),
    );
    expect(visible).toHaveLength(0);
  });

  it("writes audit log rows for mutations", async () => {
    const logs = await base.auditLog.findMany({
      where: { organizationId: orgA, entity: "Project", entityId: projectA },
      orderBy: { createdAt: "asc" },
    });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["CREATE", "DELETE"]));
  });
});
