import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import {
  createBasePrismaClient,
  createTenantPrismaClient,
  runWithTenant,
  type TenantPrismaClient,
} from "@seo/prisma";
import type { PrismaClient } from "@prisma/client";

/**
 * Prisma access point.
 * - `base`: unextended client for global models and auth flows (User,
 *   Organization, memberships-by-user, RBAC reference data). Callers must
 *   scope explicitly by the authenticated user id.
 * - `tenant`: `$extends` client enforcing `organizationId` + soft-delete
 *   (ADR-002). Always use via `withOrganization(...)` so the tenant context
 *   is active for the whole operation.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  readonly base: PrismaClient;
  readonly tenant: TenantPrismaClient;

  constructor() {
    this.base = createBasePrismaClient();
    this.tenant = createTenantPrismaClient(createBasePrismaClient());
  }

  async onModuleInit(): Promise<void> {
    await this.base.$connect();
    this.logger.log("Prisma connected (base + tenant clients)");
  }

  async onModuleDestroy(): Promise<void> {
    await this.base.$disconnect();
    await (this.tenant as unknown as { $disconnect: () => Promise<void> }).$disconnect();
  }

  /**
   * Runs `fn` inside a tenant context bound to `organizationId`.
   * The tenant client used inside `fn` enforces isolation fail-closed.
   */
  withOrganization<T>(
    organizationId: string,
    actorId: string | null,
    fn: () => Promise<T>,
  ): Promise<T> {
    return runWithTenant({ organizationId, actorId }, fn);
  }
}
