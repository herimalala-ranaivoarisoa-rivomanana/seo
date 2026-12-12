import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { runWithTenantSync } from "@seo/prisma";
import type { Observable } from "rxjs";

/**
 * Establishes the AsyncLocalStorage tenant context for org-scoped requests
 * so the Prisma `$extends` extension enforces `organizationId` isolation
 * (ADR-002). Services additionally wrap critical calls with
 * `PrismaService.withOrganization(...)` for deterministic scoping across
 * the Nest subscription lifecycle.
 */
@Injectable()
export class OrganizationContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      user?: { userId: string };
      organization?: { id: string };
    }>();
    if (!request.organization) {
      return next.handle();
    }
    return runWithTenantSync(
      {
        organizationId: request.organization.id,
        actorId: request.user?.userId ?? null,
      },
      () => next.handle(),
    );
  }
}
