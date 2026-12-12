export { PrismaClient } from "@prisma/client";
export type { Prisma } from "@prisma/client";
export {
  createBasePrismaClient,
  createTenantPrismaClient,
  withTenantExtension,
  type TenantPrismaClient,
} from "./client";
export {
  SOFT_DELETE_MODELS,
  TENANT_SCOPED_MODELS,
  TenantContextMissingError,
  TenantRecordNotFoundError,
  getTenantContext,
  runWithTenant,
  runWithTenantSync,
  type TenantContext,
} from "./tenant-context";
export { seedRbac } from "./seed";
