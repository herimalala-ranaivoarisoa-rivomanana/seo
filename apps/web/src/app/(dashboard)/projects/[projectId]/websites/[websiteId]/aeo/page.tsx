"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchAeoOverview, runAeoAudit } from "@/lib/api";

const COMPONENT_LABELS: Array<{ key: keyof import("@/lib/api").AeoEvaluation["breakdown"]; label: string; max: number }> = [
  { key: "directAnswer", label: "Direct answer", max: 25 },
  { key: "qaBlocks", label: "Q&A blocks", max: 20 },
  { key: "definitions", label: "Definitions", max: 15 },
  { key: "structuredContent", label: "Lists & tables", max: 15 },
  { key: "citationsTrust", label: "Citations & trust", max: 15 },
  { key: "intentCoverage", label: "Intent coverage", max: 10 },
];

function ScoreBar({ value, max }: { value: number; max: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full bg-primary" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
    </div>
  );
}

/**
 * AEO Content Inspector (Module 4): page-by-page answer-readiness breakdown
 * (Q&A, definitions, lists/tables, citations/trust, intent coverage) with
 * optimization suggestions. Scores are internal readiness heuristics —
 * explicitly NOT guaranteed AI citation rules.
 */
export default function AeoPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const overviewQuery = useQuery({ queryKey: ["aeo-overview", websiteId], queryFn: () => fetchAeoOverview(websiteId) });

  const auditMutation = useMutation({
    mutationFn: () => runAeoAudit(websiteId),
    onSuccess: async (result) => {
      setBanner(`AEO audit complete — average readiness ${result.averageScore}/100 across ${result.pagesEvaluated} page(s), ${result.issuesCreated} issue(s) recorded.`);
      await queryClient.invalidateQueries({ queryKey: ["aeo-overview", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["seo-issues-top", websiteId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "AEO audit failed"),
  });

  const data = overviewQuery.data;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">AEO Content Inspector</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Answer-readiness per page: direct answers, Q&amp;A blocks, definitions, lists/tables, citations and intent
            coverage.
          </p>
        </div>
        <Button onClick={() => auditMutation.mutate()} disabled={auditMutation.isPending}>
          {auditMutation.isPending ? "Analyzing…" : "Run AEO audit"}
        </Button>
      </div>

      {data ? (
        <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
          <strong>How to read these scores:</strong> {data.disclaimer}
        </p>
      ) : null}
      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {overviewQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading AEO evaluation…</p>
      ) : overviewQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {overviewQuery.error instanceof Error ? overviewQuery.error.message : "Failed to load AEO data"}
        </p>
      ) : !data || data.totalPages === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No crawled pages yet. Run a crawl first — the crawler extracts Q&amp;A, definition, list/table and citation
          signals that feed this inspector.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Average readiness</p>
              <p className="mt-1 text-3xl font-bold">
                {data.averageScore}
                <span className="text-base font-normal text-muted-foreground">/100</span>
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pages evaluated</p>
              <p className="mt-1 text-3xl font-bold">{data.totalPages}</p>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Pages scoring ≥ 70</p>
              <p className="mt-1 text-3xl font-bold">{data.pages.filter((p) => p.score >= 70).length}</p>
            </div>
          </div>

          <div className="space-y-3">
            {data.pages.map((page) => {
              const expanded = expandedId === page.pageId;
              return (
                <article key={page.pageId} className="rounded-lg border bg-card p-4 shadow-sm">
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 text-left"
                    onClick={() => setExpandedId(expanded ? null : page.pageId)}
                    aria-expanded={expanded}
                  >
                    <span className="font-mono text-[13px] font-medium">
                      {(() => {
                        try {
                          return new URL(page.url).pathname;
                        } catch {
                          return page.url;
                        }
                      })()}
                    </span>
                    <Badge variant={page.score >= 70 ? "success" : page.score >= 40 ? "warning" : "destructive"}>
                      {page.score}/100
                    </Badge>
                    <span className="text-xs text-muted-foreground">{page.issues.length} suggestion(s)</span>
                    <span className="ml-auto text-xs text-muted-foreground">{expanded ? "Hide breakdown" : "Show breakdown"}</span>
                  </button>

                  <div className="mt-3">
                    <ScoreBar value={page.score} max={100} />
                  </div>

                  {expanded ? (
                    <div className="mt-4 space-y-4">
                      <div className="grid gap-2 sm:grid-cols-2">
                        {COMPONENT_LABELS.map((component) => (
                          <div key={component.key}>
                            <div className="mb-1 flex justify-between text-xs">
                              <span>{component.label}</span>
                              <span className="text-muted-foreground">
                                {page.breakdown[component.key]}/{component.max}
                              </span>
                            </div>
                            <ScoreBar value={page.breakdown[component.key]} max={component.max} />
                          </div>
                        ))}
                      </div>
                      {page.issues.length > 0 ? (
                        <ul className="space-y-2">
                          {page.issues.map((issue, index) => (
                            <li key={index} className="rounded-md border p-3 text-sm">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant={issue.severity === "HIGH" ? "destructive" : issue.severity === "MEDIUM" ? "warning" : "secondary"}>
                                  {issue.severity}
                                </Badge>
                                <span className="font-medium">{issue.title}</span>
                                <span className="font-mono text-xs text-muted-foreground">{issue.type}</span>
                              </div>
                              <p className="mt-1 max-w-3xl">{issue.description}</p>
                              <p className="mt-1 max-w-3xl text-muted-foreground">
                                <span className="font-medium text-foreground">Suggestion: </span>
                                {issue.solution}
                              </p>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted-foreground">No AEO suggestions — this page is answer-ready by our heuristic.</p>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
