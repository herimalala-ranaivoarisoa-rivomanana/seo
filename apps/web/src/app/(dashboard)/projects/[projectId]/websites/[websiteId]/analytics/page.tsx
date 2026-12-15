"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  detectAnomalies,
  fetchAnalyticsComparison,
  fetchAnomalies,
  fetchGa4Overview,
  fetchSearchPerformance,
  fetchTopPages,
  fetchTopQueries,
} from "@/lib/api";

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function defaultRange(days: number): { from: string; to: string } {
  const to = new Date();
  to.setUTCDate(to.getUTCDate() - 1);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: ymd(from), to: ymd(to) };
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Analytics views (Module 5): Search Console performance (time series,
 * queries/pages, period comparison with winning/losing + emerging +
 * striking-distance), GA4 organic traffic & conversions, and the anomaly
 * alerts banner/feed with statistical explanations.
 */
export default function AnalyticsPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const initial = defaultRange(28);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [banner, setBanner] = useState<string | null>(null);

  const seriesQuery = useQuery({
    queryKey: ["gsc-series", websiteId, from, to],
    queryFn: () => fetchSearchPerformance(websiteId, from, to),
  });
  const queriesQuery = useQuery({
    queryKey: ["gsc-queries", websiteId, from, to],
    queryFn: () => fetchTopQueries(websiteId, from, to),
  });
  const pagesQuery = useQuery({
    queryKey: ["gsc-pages", websiteId, from, to],
    queryFn: () => fetchTopPages(websiteId, from, to),
  });
  const comparisonQuery = useQuery({
    queryKey: ["gsc-comparison", websiteId, from, to],
    queryFn: () => fetchAnalyticsComparison(websiteId, from, to),
  });
  const ga4Query = useQuery({
    queryKey: ["ga4-overview", websiteId, from, to],
    queryFn: () => fetchGa4Overview(websiteId, from, to),
  });
  const anomaliesQuery = useQuery({ queryKey: ["anomalies", websiteId], queryFn: () => fetchAnomalies(websiteId) });

  const detectMutation = useMutation({
    mutationFn: () => detectAnomalies(websiteId),
    onSuccess: async (result) => {
      setBanner(
        result.status === "insufficient-data"
          ? (result.message ?? "Not enough synced data yet for anomaly detection.")
          : `Anomaly scan complete — ${result.issuesCreated} alert(s) raised.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["anomalies", websiteId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Anomaly detection failed"),
  });

  const series = seriesQuery.data?.series ?? [];
  const totals = seriesQuery.data?.totals;
  const comparison = comparisonQuery.data;
  const ga4 = ga4Query.data;
  const anomalies = anomaliesQuery.data ?? [];

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">Analytics — Search Console &amp; GA4</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Organic performance from synced Google data. When GSC/GA4 aren’t connected yet, charts stay honestly
            empty — connect them under{" "}
            <Link href="/integrations" className="text-primary hover:underline">
              Integrations
            </Link>
            .
          </p>
        </div>
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <label htmlFor="from-date" className="text-sm font-medium">From</label>
            <Input id="from-date" type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="to-date" className="text-sm font-medium">To</label>
            <Input id="to-date" type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Button variant="outline" onClick={() => detectMutation.mutate()} disabled={detectMutation.isPending}>
            {detectMutation.isPending ? "Scanning…" : "Run anomaly scan"}
          </Button>
        </div>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {/* Anomaly alerts */}
      {anomalies.length > 0 ? (
        <div role="alert" className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-4 dark:border-red-900 dark:bg-red-950">
          <h2 className="font-medium text-red-900 dark:text-red-100">Anomaly alerts ({anomalies.length} open)</h2>
          {anomalies.slice(0, 5).map((issue) => (
            <article key={issue.id} className="text-sm text-red-950 dark:text-red-100">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="destructive">{issue.severity}</Badge>
                <span className="font-medium">{issue.title}</span>
                <span className="font-mono text-xs">{issue.type}</span>
              </div>
              <p className="mt-1 max-w-3xl">{issue.description}</p>
              <p className="mt-1 max-w-3xl opacity-80">
                <span className="font-medium">Suggested response: </span>
                {issue.solution}
              </p>
            </article>
          ))}
        </div>
      ) : null}

      {/* GSC totals + chart */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: "Clicks", value: totals?.clicks ?? 0 },
          { label: "Impressions", value: totals?.impressions ?? 0 },
          { label: "CTR", value: totals ? `${(totals.ctr * 100).toFixed(2)}%` : "—" },
          { label: "Avg position", value: totals?.position ?? "—" },
        ].map((card) => (
          <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Search performance (daily)</h2>
        {seriesQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : series.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No GSC data synced for this range yet. Connect Search Console under Integrations and run a sync — charts
            populate from real synced rows only.
          </p>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="right" orientation="right" domain={[1, "dataMax"]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area yAxisId="left" type="monotone" dataKey="clicks" stroke="#2563eb" fill="#2563eb" fillOpacity={0.25} name="Clicks" />
                <Bar yAxisId="left" dataKey="impressions" fill="#94a3b8" opacity={0.35} name="Impressions" />
                <Line yAxisId="right" type="monotone" dataKey="position" stroke="#d97706" strokeWidth={2} dot={false} name="Avg position" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        {comparison ? (
          <p className="mt-2 text-sm text-muted-foreground">
            vs previous period ({comparison.previous.from} → {comparison.previous.to}): clicks{" "}
            {comparison.deltas.clicksPct !== null ? `${comparison.deltas.clicksPct}%` : "n/a"}, impressions{" "}
            {comparison.deltas.impressionsPct !== null ? `${comparison.deltas.impressionsPct}%` : "n/a"}, position change{" "}
            {comparison.deltas.positionChange} (negative = improved).
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Winning &amp; losing pages</h2>
          {comparison && (comparison.winningPages.length > 0 || comparison.losingPages.length > 0) ? (
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <h3 className="mb-1 font-medium text-emerald-700">Winners</h3>
                <ul className="space-y-1">
                  {comparison.winningPages.map((page) => (
                    <li key={page.key} className="break-all">
                      <span className="font-mono text-xs">{pathOf(page.key)}</span>{" "}
                      <Badge variant="success">+{page.deltaClicks}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="mb-1 font-medium text-red-700">Losers</h3>
                <ul className="space-y-1">
                  {comparison.losingPages.map((page) => (
                    <li key={page.key} className="break-all">
                      <span className="font-mono text-xs">{pathOf(page.key)}</span>{" "}
                      <Badge variant="destructive">{page.deltaClicks}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No period deltas yet — needs synced data in both periods.</p>
          )}
          {comparison && comparison.emergingQueries.length > 0 ? (
            <div className="mt-3 text-sm">
              <h3 className="mb-1 font-medium">Emerging queries</h3>
              <ul className="space-y-1">
                {comparison.emergingQueries.map((q) => (
                  <li key={q.query}>
                    “{q.query}” — {q.clicks} clicks · pos {q.position}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {comparison && comparison.strikingDistance.length > 0 ? (
            <div className="mt-3 text-sm">
              <h3 className="mb-1 font-medium">Striking distance (pos 8–20)</h3>
              <ul className="space-y-1">
                {comparison.strikingDistance.map((q) => (
                  <li key={q.query}>
                    “{q.query}” — pos {q.position} · {q.impressions} impressions (small wins could reach page 1)
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {comparison && comparison.cannibalization.length > 0 ? (
            <div className="mt-3 text-sm">
              <h3 className="mb-1 font-medium">Keyword cannibalization risks</h3>
              <ul className="space-y-1">
                {comparison.cannibalization.map((group, index) => (
                  <li key={index}>
                    <span className="font-mono text-xs">{pathOf(group.pageUrl)}</span> ({group.intent}): {group.keywords.join(", ")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">GA4 organic traffic &amp; conversions</h2>
          {ga4Query.isPending ? (
            <p className="text-sm text-muted-foreground">Loading GA4…</p>
          ) : ga4 && ga4.synced ? (
            <>
              <div className="mb-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div>
                  <p className="text-muted-foreground">Sessions</p>
                  <p className="text-xl font-semibold">{ga4.totals.sessions}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Users</p>
                  <p className="text-xl font-semibold">{ga4.totals.users}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Conversions</p>
                  <p className="text-xl font-semibold">{ga4.totals.conversions}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Revenue</p>
                  <p className="text-xl font-semibold">{ga4.totals.totalRevenue}</p>
                </div>
              </div>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={ga4.dailySeries}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="sessions" stroke="#059669" fill="#059669" fillOpacity={0.25} name="Organic sessions" />
                    <Area type="monotone" dataKey="conversions" stroke="#7c3aed" fill="#7c3aed" fillOpacity={0.2} name="Conversions" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <h3 className="mb-1 mt-3 font-medium">Top landing pages by conversions</h3>
              <ul className="space-y-1 text-sm">
                {ga4.topLandingPages.slice(0, 8).map((page) => (
                  <li key={page.landingPage} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{page.landingPage}</span>
                    <Badge variant="secondary">{page.conversions} conv.</Badge>
                    <span className="text-xs text-muted-foreground">
                      {page.sessions} sessions · {page.conversionRate}% CVR · revenue {page.totalRevenue}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {ga4?.note ?? "No GA4 organic data synced yet for this range."}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <h2 className="border-b px-4 py-2 font-medium">Top queries</h2>
          {queriesQuery.isPending ? (
            <p className="p-4 text-sm text-muted-foreground">Loading…</p>
          ) : (queriesQuery.data?.queries ?? []).length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No query data synced for this range.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-4 py-2 font-medium">Query</th>
                  <th className="px-4 py-2 font-medium">Clicks</th>
                  <th className="px-4 py-2 font-medium">Impr.</th>
                  <th className="px-4 py-2 font-medium">Pos</th>
                </tr>
              </thead>
              <tbody>
                {(queriesQuery.data?.queries ?? []).slice(0, 15).map((row) => (
                  <tr key={row.query} className="border-b last:border-0">
                    <td className="px-4 py-1.5">{row.query}</td>
                    <td className="px-4 py-1.5">{row.clicks}</td>
                    <td className="px-4 py-1.5">{row.impressions}</td>
                    <td className="px-4 py-1.5">{row.position}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <h2 className="border-b px-4 py-2 font-medium">Top pages</h2>
          {pagesQuery.isPending ? (
            <p className="p-4 text-sm text-muted-foreground">Loading…</p>
          ) : (pagesQuery.data?.pages ?? []).length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No page data synced for this range.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-4 py-2 font-medium">Page</th>
                  <th className="px-4 py-2 font-medium">Clicks</th>
                  <th className="px-4 py-2 font-medium">Impr.</th>
                  <th className="px-4 py-2 font-medium">Pos</th>
                </tr>
              </thead>
              <tbody>
                {(pagesQuery.data?.pages ?? []).slice(0, 15).map((row) => (
                  <tr key={row.pageUrl} className="border-b last:border-0">
                    <td className="max-w-56 truncate px-4 py-1.5 font-mono text-xs">{pathOf(row.pageUrl)}</td>
                    <td className="px-4 py-1.5">{row.clicks}</td>
                    <td className="px-4 py-1.5">{row.impressions}</td>
                    <td className="px-4 py-1.5">{row.position}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}
