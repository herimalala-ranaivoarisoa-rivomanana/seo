"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { analyzeStructuredData, fetchProject, fetchStructuredData } from "@/lib/api";

/**
 * Structured Data inspector (Module 2): per-page Schema.org validation of
 * JSON-LD / Microdata / RDFa extractions collected by the crawler —
 * required/recommended properties, syntax errors, rich-result eligibility.
 */
export default function StructuredDataPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [banner, setBanner] = useState<string | null>(null);

  const dataQuery = useQuery({ queryKey: ["structured-data", websiteId], queryFn: () => fetchStructuredData(websiteId) });
  const projectQuery = useQuery({ queryKey: ["project", projectId], queryFn: () => fetchProject(projectId) });
  const isLocalProject = projectQuery.data?.type === "LOCAL";

  const analyzeMutation = useMutation({
    mutationFn: () => analyzeStructuredData(websiteId),
    onSuccess: async (result) => {
      setBanner(`Re-validation persisted for ${result.analyzedPages} page(s).`);
      await queryClient.invalidateQueries({ queryKey: ["structured-data", websiteId] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Analysis failed"),
  });

  function toggleExpanded(pageId: string): void {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  }

  const data = dataQuery.data;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
            ← Project overview
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">Structured Data Inspector</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Schema.org markup (JSON-LD, Microdata, RDFa) extracted during crawls, validated against required and
            recommended properties per type.
          </p>
        </div>
        <Button variant="outline" onClick={() => analyzeMutation.mutate()} disabled={analyzeMutation.isPending}>
          {analyzeMutation.isPending ? "Validating…" : "Re-validate & save"}
        </Button>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {isLocalProject ? (
        <p role="note" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <strong>LOCAL project:</strong> LocalBusiness validations below are prioritized — the technical audit
          reports missing <span className="font-mono text-xs">name / address / telephone / openingHours / geo</span>{" "}
          as LOCAL_BUSINESS issues. Keep this schema in sync with your Google Business Profile.
        </p>
      ) : null}

      {dataQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading structured data…</p>
      ) : dataQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {dataQuery.error instanceof Error ? dataQuery.error.message : "Failed to load structured data"}
        </p>
      ) : !data || data.pages.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No structured data collected yet. Run a crawl first — the crawler extracts JSON-LD, Microdata and RDFa
          from every HTML page it visits.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: "Schemas found", value: data.summary.totalSchemas },
              { label: "Valid", value: data.summary.validSchemas },
              { label: "Invalid", value: data.summary.invalidSchemas },
              { label: "Rich-result eligible", value: data.summary.eligibleRichResults },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>
          {!data.contentCheckAvailable ? (
            <p className="text-xs text-muted-foreground">
              Visible-content mismatch checks are not available for stored extractions (page text is not persisted);
              validation covers syntax and required/recommended properties.
            </p>
          ) : null}

          <div className="space-y-3">
            {data.pages.map((page) => {
              const expanded = expandedIds.has(page.pageId);
              const invalidCount = page.validations.filter((v) => !v.valid).length;
              return (
                <article key={page.pageId} className="rounded-lg border bg-card shadow-sm">
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left"
                    onClick={() => toggleExpanded(page.pageId)}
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
                    {page.title ? <span className="text-sm text-muted-foreground">{page.title}</span> : null}
                    <span className="ml-auto flex gap-2">
                      <Badge variant="secondary">{page.validations.length} schema(s)</Badge>
                      {invalidCount > 0 ? <Badge variant="destructive">{invalidCount} invalid</Badge> : <Badge variant="success">All valid</Badge>}
                    </span>
                  </button>
                  {expanded ? (
                    <div className="space-y-3 border-t px-4 py-3">
                      {page.validations.map((validation, index) => (
                        <div key={`${page.pageId}-${index}`} className="rounded-md border bg-background p-3 text-sm">
                          <div className="mb-1 flex flex-wrap items-center gap-2">
                            <span className="font-mono font-medium">{validation.type ?? "(unknown type)"}</span>
                            <Badge variant="outline">{validation.source}</Badge>
                            {validation.valid ? (
                              <Badge variant="success">Valid</Badge>
                            ) : (
                              <Badge variant="destructive">Invalid</Badge>
                            )}
                            {validation.eligibleRichResult ? <Badge variant="default">Rich-result eligible</Badge> : null}
                            {isLocalProject && validation.type === "LocalBusiness" ? (
                              <Badge variant="warning">Prioritized for LOCAL</Badge>
                            ) : null}
                          </div>
                          {validation.errors.length > 0 ? (
                            <p className="text-destructive">{validation.errors.join("; ")}</p>
                          ) : null}
                          {validation.missingRequired.length > 0 ? (
                            <p>
                              <span className="font-medium text-destructive">Missing required: </span>
                              {validation.missingRequired.join(", ")}
                            </p>
                          ) : null}
                          {validation.missingRecommended.length > 0 ? (
                            <p>
                              <span className="font-medium text-amber-700">Missing recommended: </span>
                              {validation.missingRecommended.join(", ")}
                            </p>
                          ) : null}
                          {validation.contentMismatches.length > 0 ? (
                            <p>
                              <span className="font-medium text-destructive">Content mismatches: </span>
                              {validation.contentMismatches.join("; ")}
                            </p>
                          ) : null}
                          {validation.valid &&
                          validation.missingRequired.length === 0 &&
                          validation.missingRecommended.length === 0 &&
                          validation.errors.length === 0 ? (
                            <p className="text-muted-foreground">All required and recommended properties present.</p>
                          ) : null}
                        </div>
                      ))}
                      {page.validations.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No structured data found on this page.</p>
                      ) : null}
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
