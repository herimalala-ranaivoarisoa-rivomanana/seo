import { PrismaClient } from "@prisma/client";
import { PERMISSIONS, type PermissionName, type RoleName } from "@seo/types";

/**
 * Seeds default RBAC reference data: all permissions and the five roles
 * (Owner, Admin, SEO Manager, Analyst, Viewer) with their permission sets.
 * Idempotent — safe to run repeatedly (`pnpm db:seed`).
 *
 * Permission matrix (least privilege):
 * - OWNER: every permission.
 * - ADMIN: everything except organization delete and billing management.
 * - SEO_MANAGER: day-to-day SEO execution; cannot approve HITL gates or billing.
 * - ANALYST: read/report only, plus agent reads.
 * - VIEWER: minimal read access.
 */
const ROLE_PERMISSIONS: Record<RoleName, readonly PermissionName[]> = {
  OWNER: PERMISSIONS,
  ADMIN: PERMISSIONS.filter((p) => p !== "organization:delete" && p !== "billing:manage"),
  SEO_MANAGER: [
    "organization:read",
    "project:read",
    "project:update",
    "website:read",
    "website:update",
    "crawl:execute",
    "crawl:read",
    "issue:read",
    "issue:update",
    "keyword:create",
    "keyword:read",
    "keyword:update",
    "keyword:delete",
    "competitor:create",
    "competitor:read",
    "competitor:update",
    "backlink:read",
    "backlink:import",
    "analytics:read",
    "agent:execute",
    "agent:read",
    "mcp:execute",
    "workflow:create",
    "workflow:execute",
    "workflow:read",
    "recommendation:read",
    "report:create",
    "report:read",
  ],
  ANALYST: [
    "organization:read",
    "project:read",
    "website:read",
    "crawl:read",
    "issue:read",
    "keyword:read",
    "competitor:read",
    "backlink:read",
    "analytics:read",
    "agent:read",
    "recommendation:read",
    "report:read",
    "audit:read",
  ],
  VIEWER: ["organization:read", "project:read", "website:read", "analytics:read", "recommendation:read", "report:read"],
};

const ROLE_DESCRIPTIONS: Record<RoleName, string> = {
  OWNER: "Organization owner — full control including billing",
  ADMIN: "Administrator — manages members, projects and integrations",
  SEO_MANAGER: "SEO manager — runs crawls, keywords, agents and workflows",
  ANALYST: "Analyst — read access and reporting",
  VIEWER: "Viewer — minimal read access",
};

/** Seeds permissions and roles. Exported for tests; CLI entry below. */
export async function seedRbac(prisma: PrismaClient): Promise<void> {
  for (const name of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { name },
      create: { name },
      update: {},
    });
  }
  const roles = Object.keys(ROLE_PERMISSIONS) as RoleName[];
  for (const roleName of roles) {
    const permissions = ROLE_PERMISSIONS[roleName];
    await prisma.role.upsert({
      where: { name: roleName },
      create: {
        name: roleName,
        description: ROLE_DESCRIPTIONS[roleName],
        permissions: { connect: permissions.map((name) => ({ name })) },
      },
      update: {
        description: ROLE_DESCRIPTIONS[roleName],
        permissions: { set: permissions.map((name) => ({ name })) },
      },
    });
  }
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    await seedRbac(prisma);
    console.log(`Seeded ${PERMISSIONS.length} permissions and ${Object.keys(ROLE_PERMISSIONS).length} roles`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
