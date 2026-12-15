import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { checkQuota, currentMonthStart, nextPlanTier, PLAN_LIMITS, type PlanLimits, type PlanTier, type QuotaResource } from "./plans.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface ResourceUsage {
  current: number;
  limit: number;
  remaining: number;
  percent: number;
  monthly: boolean;
}

export interface UsageSnapshot {
  plan: PlanTier;
  limits: PlanLimits;
  nextPlan: PlanTier | null;
  periodStart: string;
  usage: Record<QuotaResource, ResourceUsage>;
}

const MONTHLY: QuotaResource[] = ["crawledPages", "aiRuns", "workflowExecutions"];

/**
 * Usage accounting (Module 7): computes current consumption per quota
 * resource from live tenant rows (no stale counters). Monthly resources
 * count rows created since the 1st of the current UTC month.
 */
@Injectable()
export class BillingUsageService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async getUsage(organizationId: string, actorId: string): Promise<UsageSnapshot> {
    const monthStart = currentMonthStart();
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const tenant = this.prisma.tenant;
      const organization = await tenant.organization.findFirst({
        where: { id: organizationId, deletedAt: null },
        select: { plan: true },
      });
      if (!organization) throw new NotFoundException("Organization not found");
      const plan = organization.plan as PlanTier;
      const limits = PLAN_LIMITS[plan];

      const [
        websites,
        keywords,
        members,
        scheduledReports,
        crawlSessionsThisMonth,
        agentExecutionsThisMonth,
        aiVisibilityChecksThisMonth,
        workflowExecutionsThisMonth,
      ] = await Promise.all([
        tenant.website.count({ where: { deletedAt: null } }),
        tenant.keyword.count(),
        tenant.organizationMember.count(),
        tenant.reportSchedule.count(),
        tenant.crawlSession.findMany({
          where: { createdAt: { gte: monthStart } },
          select: { stats: true },
          take: 2_000,
        }),
        tenant.agentExecution.count({ where: { createdAt: { gte: monthStart } } }),
        tenant.aiVisibilityCheck.count({ where: { checkedAt: { gte: monthStart } } }),
        tenant.workflowExecution.count({ where: { createdAt: { gte: monthStart } } }),
      ]);

      const crawledPages = crawlSessionsThisMonth.reduce((sum, session) => {
        const stats = session.stats as { pagesCrawled?: unknown } | null;
        return sum + (typeof stats?.pagesCrawled === "number" ? stats.pagesCrawled : 0);
      }, 0);

      const currents: Record<QuotaResource, number> = {
        websites,
        crawledPages,
        trackedKeywords: keywords,
        aiRuns: agentExecutionsThisMonth + aiVisibilityChecksThisMonth,
        workflowExecutions: workflowExecutionsThisMonth,
        members,
        scheduledReports,
      };

      const usage = Object.fromEntries(
        (Object.keys(currents) as QuotaResource[]).map((resource) => {
          const checked = checkQuota(limits, resource, currents[resource]);
          return [
            resource,
            {
              current: checked.current,
              limit: checked.limit,
              remaining: checked.remaining,
              percent: checked.percent,
              monthly: MONTHLY.includes(resource),
            } satisfies ResourceUsage,
          ];
        }),
      ) as Record<QuotaResource, ResourceUsage>;

      return {
        plan,
        limits,
        nextPlan: nextPlanTier(plan),
        periodStart: monthStart.toISOString(),
        usage,
      };
    });
  }
}
