"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cancelCrawl,
  fetchCrawlSessions,
  fetchLatestAudit,
  fetchProject,
  fetchPerformance,
  fetchSeoIssues,
  pauseCrawl,
  resumeCrawl,
  runAudit,
  startCrawl,
  type PerformanceReport,
} from "@/lib/api";

const SEVERITY_ORDER = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
const SEVERITY_COLORS: Record<string, string> = {
  CRITICAL: "#dc2626",
  HIGH: "#ea580c",
  MEDIUM: "#d97706",
  LOW: "#eab308",
  INFO: "#64748b",
};

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function formatMs(value: number | null): string {
  if (value === null) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

/** Lab vs Field CWV cards — sources are always labelled, never blended. */
function CwvCards({ performance }: { performance: PerformanceReport }) {
  if (performance.status !== "ok") {
    return (
      <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        {performance.message}
      </p>
    );
  }
  const lab = performance.lab;
  const field = performance.field;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-medium">Lab — Lighthouse simulated (mobile)</h3>
          <Badge variant="secondary">LAB</Badge>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-muted-foreground">LCP (lab)</dt>
            <dd className="text-lg font-semibold">{formatMs(lab?.lcpMs ?? null)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">CLS (lab)</dt>
            <dd className="text-lg font-semibold">{lab?.cls ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Total blocking time</dt>
            <dd className="text-lg font-semibold">{formatMs(lab?.tbtMs ?? null)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Performance score</dt>
            <dd className="text-lg font-semibold">{lab?.performanceScore ?? "—"}</dd>
          </div>
        </dl>
      </div>
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-medium">Field — CrUX real users (p75)</h3>
          <Badge variant="outline">FIELD</Badge>
        </div>
        {field ? (
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted-foreground">LCP (field)</dt>
              <dd className="text-lg font-semibold">{formatMs(field.lcpMs)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">INP (field)</dt>
              <dd className="text-lg font-semibold">{formatMs(field.inpMs)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">CLS (field)</dt>
              <dd className="text-lg font-semibold">{field.cls ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Overall</dt>
              <dd className="text-lg font-semibold capitalize">{field.overallCategory ?? "—"}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            No CrUX field data for this URL yet — field metrics appear once the site receives real Chrome traffic.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Technical SEO Dashboard (Module 2): crawl control panel with live
 * progress, internal audit score, severity distribution (Recharts),
 * Core Web Vitals (Lab vs Field clearly separated) and top affected pages.
 */
export default function TechnicalSeoPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [renderJs, setRenderJs] = useState(false);
  const [maxPages, setMaxPages] = useState("100");
  const [maxDepth, setMaxDepth] = useState("3");
  const [banner, setBanner] = useState<string | null>(null);

  const sessionsQuery = useQuery({
    queryKey: ["crawl-sessions", websiteId],
    queryFn: () => fetchCrawlSessions(websiteId),
    refetchInterval: (query) => {
      const latest = (query.state.data ?? [])[0];
      return latest && ["RUNNING", "PENDING", "PAUSED"].includes(latest.status) ? 3_000 : false;
    },
  });
  const auditQuery = useQuery({ queryKey: ["latest-audit", websiteId], queryFn: () => fetchLatestAudit(websiteId) });
  const projectQuery = useQuery({ queryKey: ["project", projectId], queryFn: () => fetchProject(projectId) });
  const isLocalProject = projectQuery.data?.type === "LOCAL";
  const performanceQuery = useQuery({ queryKey: ["performance", websiteId], queryFn: () => fetchPerformance(websiteId) });
  const issuesQuery = useQuery({ queryKey: ["seo-issues-top", websiteId], queryFn: () => fetchSeoIssues(websiteId) });

  const latestSession = sessionsQuery.data?.[0] ?? null;
  const sessionStats = (latestSession?.stats ?? {}) as Record<string, unknown>;
  const pagesCrawled = typeof sessionStats.pagesCrawled === "number" ? sessionStats.pagesCrawled : 0;
  const progressMax = (() => {
    const config = (latestSession as unknown as { config?: { maxPages?: number } } | null)?.config;
    return config?.maxPages ?? 100;
  })();

  const invalidateCrawl = async () => {
    await queryClient.invalidateQueries({ queryKey: ["crawl-sessions", websiteId] });
    await queryClient.invalidateQueries({ queryKey: ["crawl-graph", websiteId] });
    await queryClient.invalidateQueries({ queryKey: ["crawl-tree", websiteId] });
    await queryClient.invalidateQueries({ queryKey: ["indexability", websiteId] });
  };

  const startMutation = useMutation({
    mutationFn: () =>
      startCrawl(websiteId, {
        renderJs,
        maxPages: Math.max(1, Number.parseInt(maxPages, 10) || 100),
        maxDepth: Math.max(0, Number.parseInt(maxDepth, 10) || 0),
      }),
    onSuccess: async () => {
      setBanner("Crawl started — progress updates live below.");
      await invalidateCrawl();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Failed to start crawl"),
  });
  const pauseMutation = useMutation({ mutationFn: () => pauseCrawl(latestSession?.id as string), onSuccess: invalidateCrawl });
  const resumeMutation = useMutation({ mutationFn: () => resumeCrawl(latestSession?.id as string), onSuccess: invalidateCrawl });
  const cancelMutation = useMutation({ mutationFn: () => cancelCrawl(latestSession?.id as string), onSuccess: invalidateCrawl });
  const auditMutation = useMutation({
    mutationFn: () => runAudit(websiteId),
    onSuccess: async (result) => {
      setBanner(`Audit complete — ${result.issuesCreated} issue(s) recorded. Score: ${String(result.summary.overallScore ?? "—")}/100.`);
      await queryClient.invalidateQueries({ queryKey: ["latest-audit", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["seo-issues-top", websiteId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Audit failed"),
  });

  const severityData = useMemo(() => {
    const counts = auditQuery.data?.issueCounts ?? {};
    return SEVERITY_ORDER.map((severity) => ({ name: severity, value: counts[severity] ?? 0 })).filter((d) => d.value > 0);
  }, [auditQuery.data]);

  const topPages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const issue of issuesQuery.data?.items ?? []) {
      if (issue.page?.url) counts.set(issue.page.url, (counts.get(issue.page.url) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [issuesQuery.data]);

  const audit = auditQuery.data ?? null;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">Technical SEO Dashboard</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Crawl control, internal audit score, severity distribution and Core Web Vitals for this website.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/projects/${projectId}/websites/${websiteId}/technical/issues`}>
            <Button variant="outline">Issue inspector</Button>
          </Link>
          <Link href={`/projects/${projectId}/websites/${websiteId}/structured-data`}>
            <Button variant="outline">Structured data</Button>
          </Link>
        </div>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {isLocalProject ? (
        <div role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <h2 className="mb-1 font-medium">LOCAL project — LocalBusiness checks prioritized</h2>
          <p>
            Because this project is type <strong>LOCAL</strong>, the technical audit automatically prioritizes{" "}
            <strong>LocalBusiness</strong> structured data. Missing LocalBusiness schema is reported as{" "}
            <span className="font-mono text-xs">LOCAL_BUSINESS_SCHEMA_MISSING</span> (HIGH), and incomplete schemas as{" "}
            <span className="font-mono text-xs">LOCAL_BUSINESS_SCHEMA_INCOMPLETE</span> listing the missing priority
            properties: <strong>name, address, telephone, openingHours, geo</strong>. Review them in the{" "}
            <Link href={`/projects/${projectId}/websites/${websiteId}/structured-data`} className="font-medium underline">
              Structured Data Inspector
            </Link>
            .
          </p>
        </div>
      ) : null}

      {/* Crawl control panel */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-1 font-medium">Crawl control</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Respect robots.txt, sitemap discovery, SSRF protection and per-host rate limiting are always on. JavaScript
          rendering uses headless Chromium when available.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label htmlFor="crawl-max-pages" className="text-sm font-medium">Max pages</label>
            <Input id="crawl-max-pages" type="number" min={1} className="w-28" value={maxPages} onChange={(e) => setMaxPages(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="crawl-max-depth" className="text-sm font-medium">Max depth</label>
            <Input id="crawl-max-depth" type="number" min={0} className="w-24" value={maxDepth} onChange={(e) => setMaxDepth(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={renderJs} onChange={(e) => setRenderJs(e.target.checked)} />
            Render JavaScript (Playwright)
          </label>
          <div className="ml-auto flex gap-2">
            <Button onClick={() => startMutation.mutate()} disabled={startMutation.isPending}>
              {startMutation.isPending ? "Starting…" : "Start crawl"}
            </Button>
            {latestSession && ["RUNNING", "PENDING"].includes(latestSession.status) ? (
              <>
                <Button variant="outline" onClick={() => pauseMutation.mutate()} disabled={pauseMutation.isPending}>Pause</Button>
                <Button variant="destructive" onClick={() => cancelMutation.mutate()} disabled={cancelMutation.isPending}>Cancel</Button>
              </>
            ) : null}
            {latestSession?.status === "PAUSED" ? (
              <Button variant="outline" onClick={() => resumeMutation.mutate()} disabled={resumeMutation.isPending}>Resume</Button>
            ) : null}
            {latestSession?.status === "FAILED" ? (
              <Button variant="outline" onClick={() => resumeMutation.mutate()} disabled={resumeMutation.isPending}>Retry crawl</Button>
            ) : null}
          </div>
        </div>

        {latestSession ? (
          <div className="mt-4 space-y-2">
            <div className="flex items-center gap-3 text-sm">
              <Badge variant={latestSession.status === "COMPLETED" ? "success" : latestSession.status === "FAILED" ? "destructive" : "secondary"}>
                {latestSession.status}
              </Badge>
              <span>
                {pagesCrawled} page(s) crawled
                {typeof sessionStats.pagesFailed === "number" ? ` · ${sessionStats.pagesFailed} failed` : ""}
                {typeof sessionStats.ssrfBlocked === "number" && sessionStats.ssrfBlocked > 0 ? ` · ${sessionStats.ssrfBlocked} SSRF-blocked` : ""}
                {typeof sessionStats.skippedRobots === "number" && sessionStats.skippedRobots > 0 ? ` · ${sessionStats.skippedRobots} skipped by robots.txt` : ""}
              </span>
              <span className="ml-auto text-muted-foreground">
                {new Date(latestSession.createdAt).toLocaleString()}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${Math.min(100, Math.round((pagesCrawled / Math.max(progressMax, 1)) * 100))}%` }}
              />
            </div>
          </div>
        ) : sessionsQuery.isPending ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading crawl sessions…</p>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">No crawl sessions yet — start your first crawl above.</p>
        )}

        {(sessionsQuery.data ?? []).length > 1 ? (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium">Crawl history ({sessionsQuery.data?.length})</summary>
            <ul className="mt-2 divide-y text-sm">
              {(sessionsQuery.data ?? []).map((session) => {
                const stats = (session.stats ?? {}) as Record<string, unknown>;
                return (
                  <li key={session.id} className="flex items-center gap-3 py-1.5">
                    <Badge variant="secondary">{session.status}</Badge>
                    <span>{new Date(session.createdAt).toLocaleString()}</span>
                    <span className="text-muted-foreground">
                      {typeof stats.pagesCrawled === "number" ? `${stats.pagesCrawled} pages` : ""}
                      {typeof stats.durationMs === "number" ? ` · ${(stats.durationMs / 1000).toFixed(1)}s` : ""}
                    </span>
                    <Link
                      href={`/projects/${projectId}/websites/${websiteId}/crawl`}
                      className="ml-auto text-primary hover:underline"
                    >
                      Visualize →
                    </Link>
                  </li>
                );
              })}
            </ul>
          </details>
        ) : null}
      </div>

      {/* Audit score + severity chart */}
      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-1 font-medium">Internal audit score</h2>
          {audit ? (
            <div className="space-y-2">
              <p className="text-4xl font-bold">
                {audit.score}
                <span className="text-lg font-normal text-muted-foreground">/100</span>
              </p>
              <p className="text-sm text-muted-foreground">
                On-page {audit.breakdown.onPage?.score ?? "—"} · Technical {audit.breakdown.technical?.score ?? "—"}
                {audit.breakdown.performance?.lab?.performanceScore !== null && audit.breakdown.performance?.lab?.performanceScore !== undefined
                  ? ` · Performance ${audit.breakdown.performance.lab.performanceScore}`
                  : ""}
              </p>
              <p className="text-xs text-muted-foreground">Last run {new Date(audit.completedAt).toLocaleString()}</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No audit yet — run one below.</p>
          )}
          <Button className="mt-3" onClick={() => auditMutation.mutate()} disabled={auditMutation.isPending}>
            {auditMutation.isPending ? "Auditing…" : "Run technical audit"}
          </Button>
          <p className="mt-2 text-xs text-muted-foreground">
            Requires at least one completed crawl session for this website.
          </p>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Issues by severity</h2>
          {severityData.length > 0 ? (
            <div className="flex flex-wrap items-center gap-4">
              <div className="h-52 w-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip />
                    <Pie data={severityData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={82} paddingAngle={2}>
                      {severityData.map((entry) => (
                        <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name] ?? "#94a3b8"} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="space-y-1 text-sm">
                {SEVERITY_ORDER.map((severity) => (
                  <li key={severity} className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: SEVERITY_COLORS[severity] }} />
                    <span className="capitalize">{severity.toLowerCase()}</span>
                    <strong>{audit?.issueCounts?.[severity] ?? 0}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No issues recorded yet. Run a crawl, then an audit.</p>
          )}
        </div>
      </div>

      {/* Core Web Vitals */}
      <div>
        <h2 className="mb-2 text-lg font-medium">Core Web Vitals (mobile)</h2>
        {performanceQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Measuring…</p>
        ) : performanceQuery.data ? (
          <CwvCards performance={performanceQuery.data} />
        ) : (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {performanceQuery.error instanceof Error ? performanceQuery.error.message : "Performance data unavailable"}
          </p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">
          Lab = Lighthouse simulated run. Field = CrUX p75 from real Chrome users (28 days) — INP exists only as field data.
        </p>
      </div>

      {/* Top affected pages */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Top affected pages</h2>
        {topPages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No issues with page context yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {topPages.map(([url, count]) => (
              <li key={url} className="flex items-center gap-3 py-1.5">
                <span className="font-mono text-[13px]">{pathOf(url)}</span>
                <Badge variant="secondary">{count} issue(s)</Badge>
                <Link
                  href={`/projects/${projectId}/websites/${websiteId}/technical/issues`}
                  className="ml-auto text-primary hover:underline"
                >
                  Inspect →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex gap-2">
        <Link href={`/projects/${projectId}/websites/${websiteId}/crawl`}>
          <Button variant="outline">Open crawl visualizer</Button>
        </Link>
        <Link href={`/projects/${projectId}/websites/${websiteId}/indexability`}>
          <Button variant="outline">Open indexability inspector</Button>
        </Link>
      </div>
    </section>
  );
}
