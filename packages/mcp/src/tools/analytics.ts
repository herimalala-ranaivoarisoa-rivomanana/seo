/** Analytics MCP tools: GA4 organic traffic, conversions, computed anomaly signals. */

import { z } from "zod";
import type { ToolDefinition } from "../types.js";
import { zodToJsonSchema } from "../types.js";
import { dayAfter, formatDay, parseDay, tenantPrisma, withToolDb } from "./_db.js";

const WebsiteIdSchema = z.string().cuid();
const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");

const rangeInput = z.object({
  websiteId: WebsiteIdSchema,
  from: DaySchema.optional(),
  to: DaySchema.optional(),
});
const trafficOutput = z.object({
  websiteId: z.string(),
  from: z.string(),
  to: z.string(),
  synced: z.boolean(),
  totals: z.object({ sessions: z.number(), users: z.number(), conversions: z.number(), totalRevenue: z.number() }),
  series: z.array(z.object({
    date: z.string(), sessions: z.number(), users: z.number(), conversions: z.number(), totalRevenue: z.number(),
  })),
  message: z.string(),
});
const conversionsOutput = z.object({
  websiteId: z.string(),
  from: z.string(),
  to: z.string(),
  synced: z.boolean(),
  totals: z.object({ sessions: z.number(), conversions: z.number(), totalRevenue: z.number() }),
  topLandingPages: z.array(z.object({
    landingPage: z.string(), sessions: z.number(), conversions: z.number(), totalRevenue: z.number(), conversionRate: z.number(),
  })),
  message: z.string(),
});
const anomaliesInput = z.object({ websiteId: WebsiteIdSchema });
const anomaliesOutput = z.object({
  websiteId: z.string(),
  window: z.object({ from: z.string(), to: z.string(), days: z.number() }),
  baseline: z.object({ days: z.number(), avgClicks: z.number(), avgImpressions: z.number(), avgCtr: z.number(), avgPosition: z.number() }),
  recent: z.object({ days: z.number(), avgClicks: z.number(), avgImpressions: z.number(), avgCtr: z.number(), avgPosition: z.number() }),
  anomalies: z.array(z.object({
    metric: z.string(), changePct: z.number().nullable(), severity: z.string(), explanation: z.string(),
  })),
  synced: z.boolean(),
  message: z.string(),
});

type RangeInput = z.infer<typeof rangeInput>;

function defaultRange(input: RangeInput): { from: string; to: string } {
  const now = new Date();
  const toDate = input.to ? parseDay(input.to) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = input.from ? parseDay(input.from) : new Date(toDate.getTime() - 27 * 86_400_000);
  return { from: formatDay(fromDate), to: formatDay(toDate) };
}

export const analyticsTools: ToolDefinition[] = [
  {
    name: "get_organic_traffic",
    description: "GA4 organic-search daily traffic (sessions/users) for a website and date range from synced data.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: rangeInput,
    outputSchema: trafficOutput,
    inputJsonSchema: zodToJsonSchema(rangeInput),
    async handler(input, context) {
      const parsed = input as RangeInput;
      const { from, to } = defaultRange(parsed);
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = await prisma.ga4TrafficDaily.findMany({
          where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
          orderBy: { date: "asc" },
          select: { date: true, sessions: true, users: true, conversions: true, totalRevenue: true },
        });
        const totals = rows.reduce(
          (acc, r) => ({
            sessions: acc.sessions + r.sessions,
            users: acc.users + r.users,
            conversions: acc.conversions + r.conversions,
            totalRevenue: acc.totalRevenue + r.totalRevenue,
          }),
          { sessions: 0, users: 0, conversions: 0, totalRevenue: 0 },
        );
        const synced = rows.length > 0;
        return {
          ok: true,
          data: {
            websiteId: parsed.websiteId,
            from,
            to,
            synced,
            totals,
            series: rows.map((r) => ({
              date: formatDay(r.date), sessions: r.sessions, users: r.users,
              conversions: r.conversions, totalRevenue: r.totalRevenue,
            })),
            message: synced
              ? `${rows.length} day(s) of GA4 organic traffic`
              : "No GA4 organic traffic synced for this website/range — connect GA4 and run a sync; nothing is fabricated.",
          },
        };
      });
    },
  },
  {
    name: "get_conversions",
    description: "GA4 conversions and top converting landing pages for a website and date range.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: rangeInput,
    outputSchema: conversionsOutput,
    inputJsonSchema: zodToJsonSchema(rangeInput),
    async handler(input, context) {
      const parsed = input as RangeInput;
      const { from, to } = defaultRange(parsed);
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const [daily, landing] = await Promise.all([
          prisma.ga4TrafficDaily.findMany({
            where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
            select: { sessions: true, conversions: true, totalRevenue: true },
          }),
          prisma.ga4LandingPage.findMany({
            where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
            select: { landingPage: true, sessions: true, conversions: true, totalRevenue: true },
          }),
        ]);
        const totals = daily.reduce(
          (acc, r) => ({ sessions: acc.sessions + r.sessions, conversions: acc.conversions + r.conversions, totalRevenue: acc.totalRevenue + r.totalRevenue }),
          { sessions: 0, conversions: 0, totalRevenue: 0 },
        );
        const grouped = new Map<string, { sessions: number; conversions: number; totalRevenue: number }>();
        for (const r of landing) {
          const g = grouped.get(r.landingPage) ?? { sessions: 0, conversions: 0, totalRevenue: 0 };
          g.sessions += r.sessions;
          g.conversions += r.conversions;
          g.totalRevenue += r.totalRevenue;
          grouped.set(r.landingPage, g);
        }
        const topLandingPages = [...grouped.entries()]
          .map(([landingPage, g]) => ({
            landingPage,
            sessions: g.sessions,
            conversions: g.conversions,
            totalRevenue: g.totalRevenue,
            conversionRate: g.sessions > 0 ? Number(((g.conversions / g.sessions) * 100).toFixed(2)) : 0,
          }))
          .sort((a, b) => b.conversions - a.conversions)
          .slice(0, 10);
        const synced = daily.length > 0 || landing.length > 0;
        return {
          ok: true,
          data: {
            websiteId: parsed.websiteId,
            from,
            to,
            synced,
            totals,
            topLandingPages,
            message: synced ? "GA4 conversions from synced data" : "No GA4 conversion data synced for this range.",
          },
        };
      });
    },
  },
  {
    name: "detect_anomalies",
    description: "Computes explainable anomaly signals: compares the last 14 days against the prior 14-day baseline (clicks/impressions/CTR/position). Read-only computation over synced Search Console data.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: anomaliesInput,
    outputSchema: anomaliesOutput,
    inputJsonSchema: zodToJsonSchema(anomaliesInput),
    async handler(input, context) {
      const { websiteId } = input as z.infer<typeof anomaliesInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const now = new Date();
        const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const windowStart = new Date(today.getTime() - 27 * 86_400_000);
        const rows = await prisma.searchPerformance.findMany({
          where: { websiteId, date: { gte: windowStart, lt: dayAfter(formatDay(today)) } },
          orderBy: { date: "asc" },
          select: { date: true, clicks: true, impressions: true, ctr: true, position: true },
        });
        const byDay = new Map<string, { clicks: number; impressions: number; ctrWeighted: number; positionWeighted: number }>();
        for (const r of rows) {
          const key = formatDay(r.date);
          const g = byDay.get(key) ?? { clicks: 0, impressions: 0, ctrWeighted: 0, positionWeighted: 0 };
          g.clicks += r.clicks;
          g.impressions += r.impressions;
          g.ctrWeighted += r.ctr * r.impressions;
          g.positionWeighted += r.position * r.impressions;
          byDay.set(key, g);
        }
        const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
        const summarize = (slice: Array<[string, { clicks: number; impressions: number; ctrWeighted: number; positionWeighted: number }]>) => {
          const impressions = slice.reduce((s, [, v]) => s + v.impressions, 0);
          const clicks = slice.reduce((s, [, v]) => s + v.clicks, 0);
          const n = Math.max(slice.length, 1);
          return {
            days: slice.length,
            avgClicks: Number((clicks / n).toFixed(2)),
            avgImpressions: Number((impressions / n).toFixed(2)),
            avgCtr: impressions > 0 ? Number((slice.reduce((s, [, v]) => s + v.ctrWeighted, 0) / impressions).toFixed(4)) : 0,
            avgPosition: impressions > 0 ? Number((slice.reduce((s, [, v]) => s + v.positionWeighted, 0) / impressions).toFixed(2)) : 0,
          };
        };
        const baselineSlice = days.slice(0, 14);
        const recentSlice = days.slice(-14);
        const baseline = summarize(baselineSlice);
        const recent = summarize(recentSlice);
        const anomalies: Array<{ metric: string; changePct: number | null; severity: string; explanation: string }> = [];
        const pct = (cur: number, base: number) => (base === 0 ? null : Number((((cur - base) / base) * 100).toFixed(2)));
        const clicksPct = pct(recent.avgClicks, baseline.avgClicks);
        if (clicksPct !== null && clicksPct <= -35) {
          anomalies.push({
            metric: "clicks", changePct: clicksPct,
            severity: clicksPct <= -60 ? "CRITICAL" : "HIGH",
            explanation: `Average daily clicks fell ${Math.abs(clicksPct)}% (${baseline.avgClicks} → ${recent.avgClicks}) vs the prior 14-day baseline.`,
          });
        }
        const impressionsPct = pct(recent.avgImpressions, baseline.avgImpressions);
        if (impressionsPct !== null && impressionsPct <= -35) {
          anomalies.push({
            metric: "impressions", changePct: impressionsPct,
            severity: impressionsPct <= -60 ? "CRITICAL" : "HIGH",
            explanation: `Average daily impressions fell ${Math.abs(impressionsPct)}% (${baseline.avgImpressions} → ${recent.avgImpressions}) vs baseline.`,
          });
        }
        const ctrPct = pct(recent.avgCtr, baseline.avgCtr);
        if (ctrPct !== null && ctrPct <= -25) {
          anomalies.push({
            metric: "ctr", changePct: ctrPct,
            severity: ctrPct <= -50 ? "HIGH" : "MEDIUM",
            explanation: `Average CTR fell ${Math.abs(ctrPct)}% (${baseline.avgCtr} → ${recent.avgCtr}) vs baseline.`,
          });
        }
        const positionDelta = Number((recent.avgPosition - baseline.avgPosition).toFixed(2));
        if (positionDelta >= 3) {
          anomalies.push({
            metric: "position", changePct: null,
            severity: positionDelta >= 6 ? "HIGH" : "MEDIUM",
            explanation: `Average position worsened by ${positionDelta} (${baseline.avgPosition} → ${recent.avgPosition}) vs baseline.`,
          });
        }
        const synced = rows.length > 0;
        return {
          ok: true,
          data: {
            websiteId,
            window: { from: formatDay(windowStart), to: formatDay(today), days: 28 },
            baseline,
            recent,
            anomalies,
            synced,
            message: synced
              ? `${anomalies.length} anomaly signal(s) detected (baseline 14d vs recent 14d)`
              : "No Search Console data in the last 28 days — nothing computed, nothing fabricated.",
          },
        };
      });
    },
  },
];
