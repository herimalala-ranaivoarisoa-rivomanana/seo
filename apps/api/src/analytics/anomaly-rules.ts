/**
 * Explainable statistical anomaly detection (Module 5).
 * Rolling baseline (prior N days, excluding the latest day) with mean/σ
 * Z-scores plus percentage-drop thresholds. Every alert carries the exact
 * numbers behind the verdict so users can judge the root cause themselves.
 * Pure functions — unit-tested thresholds.
 */

export interface DailyPoint {
  date: string; // YYYY-MM-DD
  clicks: number;
  impressions: number;
  ctr: number; // fraction 0..1 (clicks/impressions)
  position: number; // impression-weighted average position
  conversions?: number;
}

export type AnomalySeverity = "CRITICAL" | "HIGH" | "MEDIUM";

export interface AnomalyDraft {
  type: string;
  severity: AnomalySeverity;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
}

export const ANOMALY_ISSUE_TYPES = [
  "ANOMALY_TRAFFIC_DROP",
  "ANOMALY_IMPRESSIONS_DROP",
  "ANOMALY_CTR_DROP",
  "ANOMALY_POSITION_DROP",
  "ANOMALY_CONVERSION_DROP",
  "ANOMALY_TECHNICAL_ERROR_SPIKE",
] as const;

export const ANOMALY_THRESHOLDS = {
  baselineDays: 14,
  minBaselineDays: 7,
  zScoreLimit: -2.5,
  clicksDropPct: -35,
  impressionsDropPct: -35,
  ctrDropPct: -25,
  ctrMinBaselineImpressionsPerDay: 100,
  positionWorsening: 3,
  conversionDropPct: -40,
  conversionMinBaselinePerDay: 3,
} as const;

interface BaselineStats {
  mean: number;
  stddev: number;
  count: number;
}

function stats(values: number[]): BaselineStats {
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
  const variance =
    values.length > 0 ? values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length : 0;
  return { mean, stddev: Math.sqrt(variance), count: values.length };
}

function zScore(current: number, baseline: BaselineStats): number | null {
  if (baseline.stddev === 0) return null;
  return Number(((current - baseline.mean) / baseline.stddev).toFixed(2));
}

function dropPct(current: number, mean: number): number | null {
  if (mean === 0) return null;
  return Number((((current - mean) / mean) * 100).toFixed(1));
}

/**
 * Evaluates the latest day against the rolling baseline.
 * `points` must be date-ascending and cover at least minBaselineDays+1 days.
 */
export function evaluateAnomalies(points: DailyPoint[], baselineDays = ANOMALY_THRESHOLDS.baselineDays): AnomalyDraft[] {
  if (points.length < ANOMALY_THRESHOLDS.minBaselineDays + 1) return [];
  const current = points[points.length - 1] as DailyPoint;
  const baseline = points.slice(Math.max(0, points.length - 1 - baselineDays), -1);
  const drafts: AnomalyDraft[] = [];

  const checkDrop = (args: {
    metric: "clicks" | "impressions" | "conversions";
    type: string;
    title: string;
    severity: AnomalySeverity;
    zLimit: number;
    dropLimitPct: number;
    extract: (p: DailyPoint) => number;
    unit: string;
    why: string;
    solution: string;
    minBaselineMean?: number;
  }): void => {
    const values = baseline.map(args.extract);
    const base = stats(values);
    if (args.minBaselineMean !== undefined && base.mean < args.minBaselineMean) return;
    const currentValue = args.extract(current);
    const z = zScore(currentValue, base);
    const pct = dropPct(currentValue, base.mean);
    const zHit = z !== null && z <= args.zLimit;
    const pctHit = pct !== null && pct <= args.dropLimitPct;
    if (!zHit && !pctHit) return;
    drafts.push({
      type: args.type,
      severity: args.severity,
      title: args.title,
      description: `${args.why} Today (${current.date}) ${args.metric} was ${currentValue} vs a ${baselineDays}-day baseline mean of ${base.mean.toFixed(1)} (±${base.stddev.toFixed(1)}), a ${pct ?? 0}% change (Z-score ${z ?? "n/a"}).`,
      technicalProof: {
        metric: args.metric,
        unit: args.unit,
        current: currentValue,
        currentDate: current.date,
        baselineMean: Number(base.mean.toFixed(2)),
        baselineStddev: Number(base.stddev.toFixed(2)),
        baselineDays: base.count,
        zScore: z,
        changePct: pct,
        thresholds: { zScoreLimit: args.zLimit, dropPctLimit: args.dropLimitPct },
      },
      solution: args.solution,
    });
  };

  checkDrop({
    metric: "clicks",
    type: "ANOMALY_TRAFFIC_DROP",
    title: "Sudden organic traffic drop detected",
    severity: "HIGH",
    zLimit: ANOMALY_THRESHOLDS.zScoreLimit,
    dropLimitPct: ANOMALY_THRESHOLDS.clicksDropPct,
    extract: (p) => p.clicks,
    unit: "clicks/day",
    why: "Clicks fell abnormally versus the rolling baseline — a pattern consistent with an indexing/competing-content change or a site regression rather than normal variance.",
    solution:
      "Check Search Console coverage for newly excluded pages, recent deploys/content changes, and ranking losses on top queries (see period comparison). Roll back suspect changes if the drop aligns with a release.",
  });
  checkDrop({
    metric: "impressions",
    type: "ANOMALY_IMPRESSIONS_DROP",
    severity: "HIGH",
    zLimit: ANOMALY_THRESHOLDS.zScoreLimit,
    dropLimitPct: ANOMALY_THRESHOLDS.impressionsDropPct,
    extract: (p) => p.impressions,
    unit: "impressions/day",
    why: "Impressions fell abnormally — fewer pages/queries are being shown at all, which usually precedes click losses.",
    solution:
      "Inspect coverage/indexing exclusions and any robots/canonical changes in the last days; check for site-wide template regressions.",
    title: "Sudden impression drop detected",
  });
  checkDrop({
    metric: "conversions",
    type: "ANOMALY_CONVERSION_DROP",
    title: "Sudden conversion drop detected",
    severity: "HIGH",
    zLimit: ANOMALY_THRESHOLDS.zScoreLimit,
    dropLimitPct: ANOMALY_THRESHOLDS.conversionDropPct,
    extract: (p) => p.conversions ?? 0,
    unit: "conversions/day",
    why: "GA4 conversions dropped abnormally versus baseline while this check also considers traffic — verify tracking and landing-page changes before blaming SEO.",
    solution:
      "Verify GA4 key-event tracking still fires, check landing pages with the largest conversion losses, and correlate with releases (checkout/form changes).",
    minBaselineMean: ANOMALY_THRESHOLDS.conversionMinBaselinePerDay,
  });

  // CTR relative decline (needs meaningful baseline volume).
  {
    const baseImpr = stats(baseline.map((p) => p.impressions));
    const baseCtr = stats(baseline.map((p) => p.ctr));
    const pct = dropPct(current.ctr, baseCtr.mean);
    if (pct !== null && pct <= ANOMALY_THRESHOLDS.ctrDropPct && baseImpr.mean >= ANOMALY_THRESHOLDS.ctrMinBaselineImpressionsPerDay) {
      drafts.push({
        type: "ANOMALY_CTR_DROP",
        severity: "MEDIUM",
        title: "Click-through rate declined abnormally",
        description: `CTR fell to ${(current.ctr * 100).toFixed(2)}% from a baseline mean of ${(baseCtr.mean * 100).toFixed(2)}% (${pct}% relative) while baseline impressions averaged ${baseImpr.mean.toFixed(0)}/day. Position shifts or snippet changes are typical causes.`,
        technicalProof: {
          metric: "ctr",
          current: Number(current.ctr.toFixed(4)),
          baselineMean: Number(baseCtr.mean.toFixed(4)),
          baselineStddev: Number(baseCtr.stddev.toFixed(4)),
          changePct: pct,
          baselineImpressionsPerDay: Number(baseImpr.mean.toFixed(1)),
        },
        solution: "Check title/meta changes and average-position movement for top queries; refresh snippets on the biggest impression losers.",
      });
    }
  }

  // Average position worsening.
  {
    const basePos = stats(baseline.map((p) => p.position));
    const worsening = Number((current.position - basePos.mean).toFixed(1));
    if (worsening >= ANOMALY_THRESHOLDS.positionWorsening) {
      drafts.push({
        type: "ANOMALY_POSITION_DROP",
        severity: "MEDIUM",
        title: `Average position worsened by ${worsening} places`,
        description: `Impression-weighted average position moved from ${basePos.mean.toFixed(1)} (baseline) to ${current.position.toFixed(1)} today — a drop of ${worsening} positions, beyond normal weekly variance.`,
        technicalProof: {
          metric: "position",
          current: current.position,
          baselineMean: Number(basePos.mean.toFixed(2)),
          baselineStddev: Number(basePos.stddev.toFixed(2)),
          changePct: null,
          worseningPositions: worsening,
        },
        solution: "Identify the queries/pages driving the position loss in the period comparison and check competitor/content changes since the baseline window.",
      });
    }
  }

  return drafts;
}

/** Technical error spike draft from daily 5xx counts (today vs baseline mean). */
export function evaluateTechnicalErrorSpike(args: {
  todayErrors: number;
  baselineDailyMean: number;
  windowDays: number;
}): AnomalyDraft | null {
  const { todayErrors, baselineDailyMean, windowDays } = args;
  if (baselineDailyMean <= 0 || todayErrors < 5) return null;
  const multiple = todayErrors / baselineDailyMean;
  if (multiple < 3) return null;
  return {
    type: "ANOMALY_TECHNICAL_ERROR_SPIKE",
    severity: "HIGH",
    title: `Server-error spike: ${todayErrors} pages returning 5xx today`,
    description: `Crawl results today contain ${todayErrors} server-error responses vs a ${windowDays}-day baseline mean of ${baselineDailyMean.toFixed(1)}/day (${multiple.toFixed(1)}×). Error spikes usually follow deploys or infrastructure issues and directly remove pages from the index.`,
    technicalProof: { metric: "http5xxPages", current: todayErrors, baselineMean: Number(baselineDailyMean.toFixed(2)), multiple: Number(multiple.toFixed(1)), windowDays },
    solution: "Check server/application logs for the failing paths, roll back recent deploys if correlated, and re-crawl affected sections after the fix.",
  };
}
