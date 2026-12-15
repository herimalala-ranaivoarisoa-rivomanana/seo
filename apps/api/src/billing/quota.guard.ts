import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { BillingUsageService } from "./billing-usage.service.js";
import { checkQuota, nextPlanTier, PLAN_LIMITS, type PlanTier, type QuotaResource } from "./plans.js";
import { REQUIRE_QUOTA_KEY } from "./quota.decorator.js";

/**
 * QuotaGuard (Module 7): enforces plan limits declared with @RequireQuota.
 * Runs after JwtAuthGuard (needs the actor) and before OrganizationGuard
 * (reads the same `x-organization-id` header itself). When the organization
 * cannot be resolved (missing header / non-member) it abstains and lets
 * OrganizationGuard produce the proper 403/404. Rejection is HTTP 402 with
 * RFC-7807-shaped detail + structured `errors.quota` payload and upgrade guidance.
 */
@Injectable()
export class QuotaGuard implements CanActivate {
  constructor(
    @Inject(BillingUsageService) private readonly usage: BillingUsageService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const resource = this.reflector.getAllAndOverride<QuotaResource | undefined>(REQUIRE_QUOTA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!resource) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: { userId: string };
    }>();
    const headerOrg = request.headers["x-organization-id"];
    const organizationId = typeof headerOrg === "string" && headerOrg.length > 0 ? headerOrg : undefined;
    const actorId = request.user?.userId;
    if (!organizationId || !actorId) return true;

    let snapshot;
    try {
      snapshot = await this.usage.getUsage(organizationId, actorId);
    } catch (error) {
      if (error instanceof NotFoundException) return true;
      throw error;
    }

    const limits = PLAN_LIMITS[snapshot.plan];
    const current = snapshot.usage[resource].current;
    const checked = checkQuota(limits, resource, current);
    if (checked.allowed) return true;

    const upgradeTo = nextPlanTier(snapshot.plan as PlanTier);
    const upgradeHint = upgradeTo
      ? `Upgrade to ${upgradeTo} for a ${resource} limit of ${PLAN_LIMITS[upgradeTo][resource]} (Settings → Billing).`
      : `You are on the highest plan (${snapshot.plan}); contact support to raise limits.`;
    throw new HttpException(
      {
        message: `QUOTA_EXCEEDED: ${resource} limit reached on the ${snapshot.plan} plan (current ${current} of ${checked.limit}). ${upgradeHint}`,
        errors: {
          quota: [
            `resource=${resource}`,
            `current=${current}`,
            `limit=${checked.limit}`,
            `plan=${snapshot.plan}`,
            ...(upgradeTo ? [`upgradeTo=${upgradeTo}`] : []),
          ],
        },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
