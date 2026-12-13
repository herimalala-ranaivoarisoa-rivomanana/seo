"use client";

import { Fragment, use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  analyzeIndexability,
  fetchIndexability,
  type IndexabilityEvaluation,
} from "@/lib/api";

function severityVariant(severity: string): BadgeVariant {
  if (severity === "CRITICAL" || severity === "HIGH") return "destructive";
  if (severity === "MEDIUM") return "warning";
  return "secondary";
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Indexability Inspector (Module 1): every discovered page with a clear
 * verdict — indexable or blocked, and why — plus expandable, plain-language
 * explanations with technical proof and a proposed fix for each issue.
 */
export default function IndexabilityPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [banner, setBanner] = useState<string | null>(null);

  const evaluationQuery = useQuery({
    queryKey: ["indexability", websiteId],
    queryFn: () => fetchIndexability(websiteId),
  });

  const analyzeMutation = useMutation({
    mutationFn: () => analyzeIndexability(websiteId),
    onSuccess: async (result) => {
      setBanner(`Analysis complete — ${result.issuesCreated} issue(s) persisted for this website.`);
      await queryClient.invalidateQueries({ queryKey: ["indexability", websiteId] });
    },
    onError: (error) => setBanner(error instanceof Error ? error.message : "Analysis failed"),
  });

  function toggleExpanded(pageId: string): void {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  }

  const pages: IndexabilityEvaluation[] = (evaluationQuery.data?.pages ?? []).filter((page) =>
    page.url.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const summary = evaluationQuery.data?.summary;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">Indexability Inspector</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            For every discovered page: can search engines index it — and if not, exactly why, what we observed, and
            how to fix it.
          </p>
        </div>
        <Button onClick={() => analyzeMutation.mutate()} disabled={analyzeMutation.isPending || evaluationQuery.isPending}>
          {analyzeMutation.isPending ? "Analyzing…" : "Run analysis & save issues"}
        </Button>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {evaluationQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading indexability evaluation…</p>
      ) : evaluationQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {evaluationQuery.error instanceof Error ? evaluationQuery.error.message : "Failed to load indexability data"}
        </p>
      ) : !summary || summary.totalPages === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No discovered pages yet. Once the crawler (Phase 3) has crawled this website, each page will be evaluated
          here for noindex directives, canonicals, orphans and redirect chains.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {[
              { label: "Pages evaluated", value: summary.totalPages },
              { label: "Indexable", value: summary.indexablePages },
              { label: "Blocked", value: summary.blockedPages },
              { label: "Orphans", value: summary.orphanPages },
              { label: "Issues found", value: summary.totalIssues },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="max-w-sm">
            <label htmlFor="page-search" className="sr-only">Search pages</label>
            <Input id="page-search" placeholder="Filter by URL…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>

          <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="w-8 px-2 py-2" />
                  <th className="px-4 py-2 font-medium">Page</th>
                  <th className="px-4 py-2 font-medium">Verdict</th>
                  <th className="px-4 py-2 font-medium">Blocked by</th>
                  <th className="px-4 py-2 font-medium">Inbound links</th>
                  <th className="px-4 py-2 font-medium">Issues</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((page) => {
                  const expanded = expandedIds.has(page.pageId);
                  return (
                    <Fragment key={page.pageId}>
                      <tr className="border-b last:border-0">
                        <td className="px-2 py-2">
                          {page.issues.length > 0 ? (
                            <button
                              type="button"
                              aria-label={expanded ? "Collapse explanation" : "Expand explanation"}
                              onClick={() => toggleExpanded(page.pageId)}
                              className="rounded p-0.5 hover:bg-accent"
                            >
                              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          ) : null}
                        </td>
                        <td className="px-4 py-2">
                          <span className="font-mono text-[13px]">{pathOf(page.url)}</span>
                          <span className="block text-xs text-muted-foreground">HTTP {page.effectiveStatusCode ?? "—"} · depth {page.depth}</span>
                        </td>
                        <td className="px-4 py-2">
                          {page.indexable ? (
                            <Badge variant="success">Indexable</Badge>
                          ) : (
                            <Badge variant="destructive">Blocked</Badge>
                          )}
                          {page.isOrphan ? <Badge variant="warning" className="ml-1">Orphan</Badge> : null}
                        </td>
                        <td className="px-4 py-2">
                          {page.blockedBy.length === 0 ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {page.blockedBy.map((reason) => (
                                <Badge key={reason} variant="outline">{reason}</Badge>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2">{page.inboundLinks}</td>
                        <td className="px-4 py-2">{page.issues.length}</td>
                      </tr>
                      {expanded
                        ? page.issues.map((issue, index) => (
                            <tr key={`${page.pageId}-${issue.type}-${index}`} className="border-b bg-muted/30 last:border-0">
                              <td />
                              <td colSpan={5} className="px-4 py-3">
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant={severityVariant(issue.severity)}>{issue.severity}</Badge>
                                    <span className="font-medium">{issue.title}</span>
                                    <span className="font-mono text-xs text-muted-foreground">{issue.type}</span>
                                  </div>
                                  <p className="max-w-3xl">{issue.description}</p>
                                  <details>
                                    <summary className="cursor-pointer text-xs font-medium">Technical proof</summary>
                                    <pre className="mt-1 max-w-3xl overflow-x-auto rounded bg-background p-2 font-mono text-[11px]">
                                      {JSON.stringify(issue.technicalProof, null, 2)}
                                    </pre>
                                  </details>
                                  <p className="max-w-3xl whitespace-pre-line">
                                    <span className="font-medium">Suggested fix: </span>
                                    {issue.solution}
                                  </p>
                                </div>
                              </td>
                            </tr>
                          ))
                        : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {pages.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No page matches “{search}”.</p>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
