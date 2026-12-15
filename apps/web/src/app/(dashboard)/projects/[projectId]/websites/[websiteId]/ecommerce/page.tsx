"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchEcommerceOverview, fetchSeoIssues, runEcommerceAudit } from "@/lib/api";

/**
 * E-commerce SEO dashboard (Module 3): page-type distribution from the
 * classifier (Homepage, Category, Product, Collection, Filtered, Brand…)
 * and tailored-audit results with plain-language explanations.
 */
export default function EcommercePage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);

  const overviewQuery = useQuery({ queryKey: ["ecommerce-overview", websiteId], queryFn: () => fetchEcommerceOverview(websiteId) });
  const issuesQuery = useQuery({ queryKey: ["ec-issues", websiteId], queryFn: () => fetchSeoIssues(websiteId) });

  const auditMutation = useMutation({
    mutationFn: () => runEcommerceAudit(websiteId),
    onSuccess: async (result) => {
      setBanner(`E-commerce audit complete — ${result.issuesCreated} issue(s) recorded.`);
      await queryClient.invalidateQueries({ queryKey: ["ecommerce-overview", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["ec-issues", websiteId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Audit failed"),
  });

  const ecIssues = (issuesQuery.data?.items ?? []).filter((i) => i.type.startsWith("EC_"));
  const byType = overviewQuery.data?.byType ?? {};

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">E-commerce SEO</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Tailored audits per page type — Homepage, Category, Subcategory, Product, Brand, Collection and
            Filtered/Faceted pages — plus product-schema, variant and cannibalization checks.
          </p>
        </div>
        <Button onClick={() => auditMutation.mutate()} disabled={auditMutation.isPending}>
          {auditMutation.isPending ? "Auditing…" : "Run e-commerce audit"}
        </Button>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {overviewQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading classification…</p>
      ) : (
        <>
          {!overviewQuery.data?.classified ? (
            <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              Pages are not classified yet — run the e-commerce audit to classify every URL by type.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {["HOMEPAGE", "CATEGORY", "SUBCATEGORY", "PRODUCT", "COLLECTION"].map((type) => (
              <div key={type} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{type}</p>
                <p className="mt-1 text-2xl font-semibold">{byType[type] ?? 0}</p>
              </div>
            ))}
            {["FILTERED", "BRAND", "OTHER", "UNKNOWN"].map((type) => (
              <div key={type} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{type}</p>
                <p className="mt-1 text-2xl font-semibold">{byType[type] ?? 0}</p>
              </div>
            ))}
          </div>

          <div className="rounded-lg border bg-card p-4 shadow-sm">
            <h2 className="mb-2 font-medium">E-commerce findings ({ecIssues.length})</h2>
            {ecIssues.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No e-commerce issues recorded yet. Run a crawl, then the audit above — product schema, variant,
                duplicate and facet issues will appear here with explanations.
              </p>
            ) : (
              <ul className="divide-y text-sm">
                {ecIssues.map((issue) => (
                  <li key={issue.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={issue.severity === "HIGH" || issue.severity === "CRITICAL" ? "destructive" : issue.severity === "MEDIUM" ? "warning" : "secondary"}>
                        {issue.severity}
                      </Badge>
                      <span className="font-medium">{issue.title}</span>
                      <span className="font-mono text-xs text-muted-foreground">{issue.type}</span>
                    </div>
                    <p className="mt-1 max-w-3xl">{issue.description}</p>
                    <p className="mt-1 max-w-3xl text-muted-foreground">
                      <span className="font-medium text-foreground">Fix: </span>
                      {issue.solution}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-sm text-muted-foreground">
            Manage product metadata (with human approval) from{" "}
            <Link href="/integrations" className="text-primary hover:underline">
              Integrations
            </Link>{" "}
            — the Product Optimizer analyzes each imported catalog item there.
          </p>
        </>
      )}
    </section>
  );
}
