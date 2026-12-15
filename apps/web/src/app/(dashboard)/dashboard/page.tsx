"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { fetchExecutiveDashboard } from "@/lib/api";

/**
 * Executive Global Dashboard (Module 7): organization-wide aggregation —
 * sites/projects, average SEO health (latest audit per website), organic
 * Search Console + GA4 totals (28 days), open-issue severity breakdown,
 * AI visibility score, top pending recommendations and recent agent
 * activity. Sources without synced data are labeled disconnected/demo —
 * no metric is fabricated.
 */
export default function DashboardPage() {
  const executiveQuery = useQuery({
    queryKey: ["executive-dashboard"],
    queryFn: fetchExecutiveDashboard,
    refetchInterval: 60_000,
  });
  const data = executiveQuery.data;

  const severityData = data
    ? Object.entries(data.openIssues.bySeverity).map(([severity, count]) => ({ severity, count }))
    : [];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Executive Dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Organization-wide SEO performance
            {data ? ` — ${data.organization.name ?? ""} (${data.organization.plan} plan)` : ""}. Metrics come only from
            synced sources; disconnected ones are labeled below.
          </p>
        </div>
        {data ? (
          <div className="flex flex-wrap gap-1">
            {Object.entries(data.sources).map(([source, info]) => (
              <Badge key={source} variant={info.synced ? "default" : "secondary"}>
                {source}: {info.synced ? "synced" : "disconnected"}
              </Badge>
            ))}
          </div>
        ) : null}
      </header>

      {executiveQuery.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : null}

      {executiveQuery.error ? (
        <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Failed to load executive metrics ({executiveQuery.error instanceof Error ? executiveQuery.error.message : "request failed"}).{" "}
          <button type="button" className="underline" onClick={() => void executiveQuery.refetch()}>Retry</button>
        </p>
      ) : null}

      {data?.demo ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {data.message ?? "Demo state: no data sources are synced yet."} Connect Google Search Console / GA4 in{" "}
          <Link href="/integrations" className="underline">Integrations</Link>, run a crawl + technical audit, or
          configure an AI provider to populate real metrics.
        </p>
      ) : null}

      {data ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Websites" value={String(data.totals.websites)} hint={`${data.totals.projects} project(s)`} />
            <StatCard
              label="Avg SEO health score"
              value={data.seoHealth.averageScore !== null ? String(data.seoHealth.averageScore) : "—"}
              hint={data.sources.technicalAudits.synced ? "latest audit per website" : "no audits yet — run a technical audit"}
            />
            <StatCard
              label="Organic clicks (28d)"
              value={data.sources.searchConsole.synced ? data.organic28d.clicks.toLocaleString() : "—"}
              hint={
                data.sources.searchConsole.synced
                  ? `${data.organic28d.impressions.toLocaleString()} impressions · CTR ${(data.organic28d.ctr * 100).toFixed(1)}% · pos ${data.organic28d.position}`
                  : "Search Console not synced"
              }
            />
            <StatCard
              label="AI visibility score"
              value={data.aiVisibility.score !== null ? String(data.aiVisibility.score) : "—"}
              hint={data.sources.aiVisibility.synced ? "latest daily aggregate" : "no AI visibility checks yet"}
            />
          </section>

          <section className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border p-4">
              <h2 className="font-medium">Open issues by severity</h2>
              <p className="text-sm text-muted-foreground">
                {data.openIssues.total} open issue(s) across the organization.
              </p>
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={severityData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="severity" />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#dc2626" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-lg border p-4">
              <h2 className="font-medium">GA4 organic (28 days)</h2>
              {data.sources.ga4.synced ? (
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div><dt className="text-muted-foreground">Sessions</dt><dd className="text-lg font-semibold">{data.organic28d.ga4.sessions.toLocaleString()}</dd></div>
                  <div><dt className="text-muted-foreground">Users</dt><dd className="text-lg font-semibold">{data.organic28d.ga4.users.toLocaleString()}</dd></div>
                  <div><dt className="text-muted-foreground">Conversions</dt><dd className="text-lg font-semibold">{data.organic28d.ga4.conversions.toLocaleString()}</dd></div>
                  <div><dt className="text-muted-foreground">Revenue</dt><dd className="text-lg font-semibold">${data.organic28d.ga4.totalRevenue.toLocaleString()}</dd></div>
                </dl>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  GA4 is not synced for this organization — connect GA4 in{" "}
                  <Link href="/integrations" className="underline">Integrations</Link> to see organic traffic and
                  conversions here. Nothing is estimated in the meantime.
                </p>
              )}
              <h3 className="mt-5 font-medium">Top pending recommendations</h3>
              {data.topRecommendations.length === 0 ? (
                <p className="mt-1 text-sm text-muted-foreground">No pending recommendations. Agents and audits create them automatically.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {data.topRecommendations.map((rec) => (
                    <li key={rec.id} className="flex items-center gap-2">
                      <Badge variant={rec.priority === "CRITICAL" || rec.priority === "HIGH" ? "destructive" : "secondary"}>{rec.priority}</Badge>
                      <span className="truncate">{rec.title}</span>
                      <span className="ml-auto text-xs text-muted-foreground">impact {rec.impactScore}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/recommendations" className="mt-3 inline-block text-sm underline">
                Open Recommendation Center →
              </Link>
            </div>
          </section>

          <section className="rounded-lg border p-4">
            <h2 className="font-medium">Recent agent activity</h2>
            {data.recentAgentActivity.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">
                No agent executions yet. Trigger one from a project&apos;s AI &amp; Automation view.
              </p>
            ) : (
              <ul className="mt-2 divide-y text-sm">
                {data.recentAgentActivity.map((exec) => (
                  <li key={exec.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium">{exec.agent.name}</span>
                    <Badge variant={exec.status === "COMPLETED" ? "default" : exec.status === "FAILED" ? "destructive" : "secondary"}>{exec.status}</Badge>
                    <span className="text-muted-foreground">{exec.agent.type}</span>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {new Date(exec.createdAt).toLocaleString()}
                      {exec.costUsd !== null ? ` · $${Number(exec.costUsd).toFixed(4)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
