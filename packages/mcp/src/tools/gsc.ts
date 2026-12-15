/** Google Search Console MCP tools: read models over synced Search* tables. */

import { z } from "zod";
import type { ToolDefinition } from "../types.js";
import { zodToJsonSchema } from "../types.js";
import { dayAfter, formatDay, parseDay, tenantPrisma, withToolDb } from "./_db.js";

const WebsiteIdSchema = z.string().cuid();
const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const LimitSchema = z.coerce.number().int().min(1).max(500).default(25);

const rangeInput = z.object({
  websiteId: WebsiteIdSchema.describe("Website with synced Search Console data"),
  from: DaySchema.optional().describe("Start day YYYY-MM-DD (default: 28 days ago)"),
  to: DaySchema.optional().describe("End day YYYY-MM-DD inclusive (default: today)"),
  limit: LimitSchema,
});
const rangeOutput = z.object({
  websiteId: z.string(),
  from: z.string(),
  to: z.string(),
  series: z.array(z.object({
    date: z.string(), clicks: z.number(), impressions: z.number(),
    ctr: z.number(), position: z.number(),
  })),
  totals: z.object({ clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() }),
  synced: z.boolean(),
  message: z.string(),
});
const topQueriesOutput = z.object({
  queries: z.array(z.object({
    query: z.string(), clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number(),
  })),
  total: z.number(),
  synced: z.boolean(),
  message: z.string(),
});
const topPagesOutput = z.object({
  pages: z.array(z.object({
    pageUrl: z.string(), clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number(),
  })),
  total: z.number(),
  synced: z.boolean(),
  message: z.string(),
});
const compareInput = z.object({
  websiteId: WebsiteIdSchema,
  from: DaySchema,
  to: DaySchema,
  previousFrom: DaySchema.optional(),
  previousTo: DaySchema.optional(),
});
const totalsSchema = z.object({ clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() });
const compareOutput = z.object({
  current: z.object({ from: z.string(), to: z.string(), totals: totalsSchema }),
  previous: z.object({ from: z.string(), to: z.string(), totals: totalsSchema }),
  deltas: z.object({
    clicksPct: z.number().nullable(), impressionsPct: z.number().nullable(),
    ctrPct: z.number().nullable(), positionChange: z.number(),
  }),
  synced: z.boolean(),
  message: z.string(),
});

type RangeInput = z.infer<typeof rangeInput>;

function defaultRange(input: RangeInput): { from: string; to: string } {
  const now = new Date();
  const toDate = input.to ? parseDay(input.to) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const fromDate = input.from
    ? parseDay(input.from)
    : new Date(toDate.getTime() - 27 * 86_400_000);
  return { from: formatDay(fromDate), to: formatDay(toDate) };
}

interface PerfRow { date: Date; clicks: number; impressions: number; ctr: number; position: number }

function aggregate(rows: PerfRow[]): { clicks: number; impressions: number; ctr: number; position: number } {
  const clicks = rows.reduce((s, r) => s + r.clicks, 0);
  const impressions = rows.reduce((s, r) => s + r.impressions, 0);
  const ctr = impressions > 0 ? rows.reduce((s, r) => s + r.ctr * r.impressions, 0) / impressions : 0;
  const position = impressions > 0 ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions : 0;
  return { clicks, impressions, ctr, position };
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

export const gscTools: ToolDefinition[] = [
  {
    name: "get_search_analytics",
    description: "Daily Search Console series (clicks, impressions, CTR, position) for a website and date range.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: rangeInput,
    outputSchema: rangeOutput,
    inputJsonSchema: zodToJsonSchema(rangeInput),
    async handler(input, context) {
      const parsed = input as RangeInput;
      const { from, to } = defaultRange(parsed);
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = (await prisma.searchPerformance.findMany({
          where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
          orderBy: { date: "asc" },
          select: { date: true, clicks: true, impressions: true, ctr: true, position: true },
        })) as PerfRow[];
        const byDay = new Map<string, PerfRow[]>();
        for (const row of rows) {
          const key = formatDay(row.date);
          const list = byDay.get(key) ?? [];
          list.push(row);
          byDay.set(key, list);
        }
        const series = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, dayRows]) => ({
          date,
          ...aggregate(dayRows),
        }));
        const synced = rows.length > 0;
        return {
          ok: true,
          data: {
            websiteId: parsed.websiteId,
            from,
            to,
            series,
            totals: aggregate(rows),
            synced,
            message: synced
              ? `${series.length} day(s) of Search Console data`
              : "No Search Console data synced for this website/range — nothing is fabricated; connect GSC and run a sync first.",
          },
        };
      });
    },
  },
  {
    name: "get_top_queries",
    description: "Top search queries by clicks for a website and date range.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: rangeInput,
    outputSchema: topQueriesOutput,
    inputJsonSchema: zodToJsonSchema(rangeInput),
    async handler(input, context) {
      const parsed = input as RangeInput;
      const { from, to } = defaultRange(parsed);
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = await prisma.searchQuery.findMany({
          where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
          select: { query: true, clicks: true, impressions: true, ctr: true, position: true },
        });
        const grouped = new Map<string, { clicks: number; impressions: number; ctrWeighted: number; positionWeighted: number }>();
        for (const r of rows) {
          const g = grouped.get(r.query) ?? { clicks: 0, impressions: 0, ctrWeighted: 0, positionWeighted: 0 };
          g.clicks += r.clicks;
          g.impressions += r.impressions;
          g.ctrWeighted += r.ctr * r.impressions;
          g.positionWeighted += r.position * r.impressions;
          grouped.set(r.query, g);
        }
        const queries = [...grouped.entries()]
          .map(([query, g]) => ({
            query,
            clicks: g.clicks,
            impressions: g.impressions,
            ctr: g.impressions > 0 ? g.ctrWeighted / g.impressions : 0,
            position: g.impressions > 0 ? g.positionWeighted / g.impressions : 0,
          }))
          .sort((a, b) => b.clicks - a.clicks)
          .slice(0, parsed.limit);
        const synced = rows.length > 0;
        return {
          ok: true,
          data: {
            queries,
            total: queries.length,
            synced,
            message: synced ? `Top ${queries.length} queries by clicks` : "No Search Console queries synced for this range.",
          },
        };
      });
    },
  },
  {
    name: "get_top_pages",
    description: "Top pages by clicks from Search Console for a website and date range.",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: rangeInput,
    outputSchema: topPagesOutput,
    inputJsonSchema: zodToJsonSchema(rangeInput),
    async handler(input, context) {
      const parsed = input as RangeInput;
      const { from, to } = defaultRange(parsed);
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = await prisma.searchPage.findMany({
          where: { websiteId: parsed.websiteId, date: { gte: parseDay(from), lt: dayAfter(to) } },
          select: { pageUrl: true, clicks: true, impressions: true, ctr: true, position: true },
        });
        const grouped = new Map<string, { clicks: number; impressions: number; ctrWeighted: number; positionWeighted: number }>();
        for (const r of rows) {
          const g = grouped.get(r.pageUrl) ?? { clicks: 0, impressions: 0, ctrWeighted: 0, positionWeighted: 0 };
          g.clicks += r.clicks;
          g.impressions += r.impressions;
          g.ctrWeighted += r.ctr * r.impressions;
          g.positionWeighted += r.position * r.impressions;
          grouped.set(r.pageUrl, g);
        }
        const pages = [...grouped.entries()]
          .map(([pageUrl, g]) => ({
            pageUrl,
            clicks: g.clicks,
            impressions: g.impressions,
            ctr: g.impressions > 0 ? g.ctrWeighted / g.impressions : 0,
            position: g.impressions > 0 ? g.positionWeighted / g.impressions : 0,
          }))
          .sort((a, b) => b.clicks - a.clicks)
          .slice(0, parsed.limit);
        const synced = rows.length > 0;
        return {
          ok: true,
          data: {
            pages,
            total: pages.length,
            synced,
            message: synced ? `Top ${pages.length} pages by clicks` : "No Search Console pages synced for this range.",
          },
        };
      });
    },
  },
  {
    name: "compare_periods",
    description: "Compares Search Console totals between a current period and the previous period (clicks/impressions/CTR/position deltas).",
    scope: "read",
    requiredPermissions: ["analytics:read"],
    inputSchema: compareInput,
    outputSchema: compareOutput,
    inputJsonSchema: zodToJsonSchema(compareInput),
    async handler(input, context) {
      const parsed = input as z.infer<typeof compareInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const fromDate = parseDay(parsed.from);
        const toDate = parseDay(parsed.to);
        const lengthMs = dayAfter(parsed.to).getTime() - fromDate.getTime();
        const prevToDate = parsed.previousTo ? parseDay(parsed.previousTo) : new Date(fromDate.getTime() - 86_400_000);
        const prevFromDate = parsed.previousFrom ? parseDay(parsed.previousFrom) : new Date(prevToDate.getTime() - lengthMs + 86_400_000);
        const fetchTotals = async (fromD: Date, toInclusive: Date) => {
          const endExclusive = new Date(toInclusive.getTime() + 86_400_000);
          const rows = (await prisma.searchPerformance.findMany({
            where: { websiteId: parsed.websiteId, date: { gte: fromD, lt: endExclusive } },
            select: { date: true, clicks: true, impressions: true, ctr: true, position: true },
          })) as PerfRow[];
          return { totals: aggregate(rows), synced: rows.length > 0 };
        };
        const current = await fetchTotals(fromDate, toDate);
        const previous = await fetchTotals(prevFromDate, prevToDate);
        return {
          ok: true,
          data: {
            current: { from: parsed.from, to: parsed.to, totals: current.totals },
            previous: { from: formatDay(prevFromDate), to: formatDay(prevToDate), totals: previous.totals },
            deltas: {
              clicksPct: pctChange(current.totals.clicks, previous.totals.clicks),
              impressionsPct: pctChange(current.totals.impressions, previous.totals.impressions),
              ctrPct: pctChange(current.totals.ctr, previous.totals.ctr),
              positionChange: Number((current.totals.position - previous.totals.position).toFixed(2)),
            },
            synced: current.synced || previous.synced,
            message: current.synced || previous.synced
              ? "Period comparison computed from synced Search Console data"
              : "No data in either period — connect GSC and sync first.",
          },
        };
      });
    },
  },
];
