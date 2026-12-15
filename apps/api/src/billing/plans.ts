/** Plan tiers and quota limits (Module 7). Pure constants + helpers (unit-tested). */

export type PlanTier = "FREE" | "STARTER" | "PROFESSIONAL" | "AGENCY";

/** Quota resources enforced by QuotaGuard and displayed on the billing page. */
export type QuotaResource =
  | "websites"
  | "crawledPages"
  | "trackedKeywords"
  | "aiRuns"
  | "workflowExecutions"
  | "members"
  | "scheduledReports";

/** Configurable per-plan limits. `crawledPages`, `aiRuns` and
 * `workflowExecutions` are monthly; the rest are current totals. */
export interface PlanLimits {
  websites: number;
  crawledPages: number;
  trackedKeywords: number;
  aiRuns: number;
  workflowExecutions: number;
  members: number;
  scheduledReports: number;
}

/** Monthly window for period-based resources. */
export const MONTHLY_RESOURCES: QuotaResource[] = ["crawledPages", "aiRuns", "workflowExecutions"];

export const PLAN_ORDER: PlanTier[] = ["FREE", "STARTER", "PROFESSIONAL", "AGENCY"];

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  FREE: {
    websites: 1,
    crawledPages: 500,
    trackedKeywords: 50,
    aiRuns: 10,
    workflowExecutions: 5,
    members: 1,
    scheduledReports: 0,
  },
  STARTER: {
    websites: 3,
    crawledPages: 5_000,
    trackedKeywords: 500,
    aiRuns: 100,
    workflowExecutions: 50,
    members: 3,
    scheduledReports: 1,
  },
  PROFESSIONAL: {
    websites: 10,
    crawledPages: 25_000,
    trackedKeywords: 2_500,
    aiRuns: 500,
    workflowExecutions: 250,
    members: 10,
    scheduledReports: 5,
  },
  AGENCY: {
    websites: 50,
    crawledPages: 100_000,
    trackedKeywords: 10_000,
    aiRuns: 2_500,
    workflowExecutions: 1_000,
    members: 50,
    scheduledReports: 25,
  },
};

/** Next higher tier, or null when already on the top tier. */
export function nextPlanTier(plan: PlanTier): PlanTier | null {
  const index = PLAN_ORDER.indexOf(plan);
  return index >= 0 && index < PLAN_ORDER.length - 1 ? (PLAN_ORDER[index + 1] as PlanTier) : null;
}

/** Pure quota check used by QuotaGuard and unit tests. */
export function checkQuota(
  limits: PlanLimits,
  resource: QuotaResource,
  current: number,
): { allowed: boolean; current: number; limit: number; remaining: number; percent: number } {
  const limit = limits[resource];
  const remaining = Math.max(limit - current, 0);
  const percent = limit > 0 ? Math.min(Math.round((current / limit) * 100), 100) : 100;
  return { allowed: current < limit, current, limit, remaining, percent };
}

/** Start (UTC midnight, day 1) of the current month. */
export function currentMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
