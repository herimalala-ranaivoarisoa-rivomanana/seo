"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchIntentMap, fetchSaasOverview, runSaasAudit } from "@/lib/api";

/**
 * SaaS SEO dashboard (Module 3): page-kind distribution (Homepage, Feature,
 * Solution, Industry, Pricing, Comparison, Alternative, Documentation,
 * Blog, Use Case), structural gaps, and the Keyword → Intent → Target Page
 * → Conversion Goal matrix with mismatch + cannibalization detection.
 */
export default function SaasPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);

  const overviewQuery = useQuery({ queryKey: ["saas-overview", websiteId], queryFn: () => fetchSaasOverview(websiteId) });
  const intentMapQuery = useQuery({ queryKey: ["intent-map", projectId], queryFn: () => fetchIntentMap(projectId) });

  const auditMutation = useMutation({
    mutationFn: () => runSaasAudit(websiteId),
    onSuccess: async (result) => {
      setBanner(`SaaS audit complete — ${result.issuesCreated} issue(s) recorded (gaps, mismatches, cannibalization).`);
      await queryClient.invalidateQueries({ queryKey: ["saas-overview", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["intent-map", projectId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Audit failed"),
  });

  const byType = overviewQuery.data?.byType ?? {};
  const saasTypes = ["HOMEPAGE", "FEATURE", "SOLUTION", "INDUSTRY", "PRICING", "COMPARISON", "ALTERNATIVE", "DOCUMENTATION", "BLOG", "USE_CASE"];

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">SaaS SEO — Intent to Conversion</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Keyword → Search Intent → Target Page → Conversion Goal. Mismatches and cannibalized keywords are flagged
            with the conversion goal each mapping should serve.
          </p>
        </div>
        <Button onClick={() => auditMutation.mutate()} disabled={auditMutation.isPending}>
          {auditMutation.isPending ? "Auditing…" : "Run SaaS audit"}
        </Button>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {overviewQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading SaaS overview…</p>
      ) : overviewQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {overviewQuery.error instanceof Error ? overviewQuery.error.message : "Failed to load overview"}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {saasTypes.map((type) => (
              <div key={type} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{type}</p>
                <p className="mt-1 text-2xl font-semibold">{byType[type] ?? 0}</p>
              </div>
            ))}
          </div>

          {(overviewQuery.data?.gaps ?? []).length > 0 ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950">
              <h2 className="mb-2 font-medium">Structural gaps</h2>
              <ul className="space-y-1 text-sm">
                {(overviewQuery.data?.gaps ?? []).map((gap) => (
                  <li key={gap.type}>
                    <Badge variant={gap.severity === "HIGH" ? "destructive" : "warning"}>{gap.severity}</Badge>{" "}
                    <span className="font-mono text-xs">{gap.type}</span> — {gap.explanation}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-lg border bg-card p-4 shadow-sm">
            <h2 className="mb-2 font-medium">Intent → Conversion matrix</h2>
            {intentMapQuery.isPending ? (
              <p className="text-sm text-muted-foreground">Loading mappings…</p>
            ) : intentMapQuery.isError ? (
              <p className="text-sm text-destructive">
                {intentMapQuery.error instanceof Error ? intentMapQuery.error.message : "Failed to load intent map"}
              </p>
            ) : (intentMapQuery.data?.entries ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No keywords yet. Add keywords in{" "}
                <Link href={`/projects/${projectId}/keywords`} className="text-primary hover:underline">
                  Keyword Research
                </Link>{" "}
                and map each to a target page to see the matrix.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/50 text-left">
                    <tr>
                      <th className="px-4 py-2 font-medium">Keyword</th>
                      <th className="px-4 py-2 font-medium">Intent</th>
                      <th className="px-4 py-2 font-medium">Target page</th>
                      <th className="px-4 py-2 font-medium">Page type</th>
                      <th className="px-4 py-2 font-medium">Conversion goal</th>
                      <th className="px-4 py-2 font-medium">Verdict</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(intentMapQuery.data?.entries ?? []).map((entry, index) => (
                      <tr key={`${entry.keywordId}-${index}`} className="border-b last:border-0">
                        <td className="px-4 py-2 font-medium">{entry.term}</td>
                        <td className="px-4 py-2">
                          <Badge variant="secondary">{entry.intent}</Badge>
                        </td>
                        <td className="px-4 py-2 font-mono text-[13px]">
                          {entry.targetUrl
                            ? (() => {
                                try {
                                  return new URL(entry.targetUrl).pathname;
                                } catch {
                                  return entry.targetUrl;
                                }
                              })()
                            : "— unmapped —"}
                        </td>
                        <td className="px-4 py-2">{entry.pageType ?? "—"}</td>
                        <td className="px-4 py-2">{entry.conversionGoal}</td>
                        <td className="px-4 py-2">
                          {entry.targetPageId === null ? (
                            <Badge variant="outline">No target page</Badge>
                          ) : entry.mismatch ? (
                            <Badge variant="destructive" title={entry.mismatchReason ?? undefined}>Mismatch</Badge>
                          ) : (
                            <Badge variant="success">Aligned</Badge>
                          )}
                          {entry.mismatchReason && entry.targetPageId !== null ? (
                            <span className="mt-1 block max-w-xs text-xs text-muted-foreground">{entry.mismatchReason}</span>
                          ) : entry.mismatchReason ? (
                            <span className="mt-1 block max-w-xs text-xs text-muted-foreground">{entry.mismatchReason}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(intentMapQuery.data?.cannibalization ?? []).length > 0 ? (
              <div className="mt-4 space-y-2">
                <h3 className="font-medium">Cannibalization detected</h3>
                {(intentMapQuery.data?.cannibalization ?? []).map((group, index) => (
                  <p key={index} className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {group.description}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
