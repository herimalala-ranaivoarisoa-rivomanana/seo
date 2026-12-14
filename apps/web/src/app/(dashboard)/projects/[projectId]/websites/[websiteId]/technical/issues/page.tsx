"use client";

import { Fragment, use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { inputClasses } from "@/components/ui/input";
import { fetchSeoIssues, patchSeoIssue, type SeoIssueRecord } from "@/lib/api";

const STATUS_OPTIONS = ["OPEN", "IN_PROGRESS", "FIXED", "IGNORED", "FALSE_POSITIVE"] as const;

function severityVariant(severity: string): BadgeVariant {
  if (severity === "CRITICAL" || severity === "HIGH") return "destructive";
  if (severity === "MEDIUM") return "warning";
  return "secondary";
}

function statusVariant(status: string): BadgeVariant {
  if (status === "FIXED") return "success";
  if (status === "IN_PROGRESS") return "warning";
  if (status === "IGNORED" || status === "FALSE_POSITIVE") return "outline";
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
 * SeoIssue inspector (Module 2): filterable issue list with severity/status
 * workflow. Expanding a row shows URL, technical proof, the plain-language
 * explanation, the proposed fix and status controls.
 */
export default function SeoIssueInspectorPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const queryClient = useQueryClient();
  const [severityFilter, setSeverityFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [draftStatuses, setDraftStatuses] = useState<Record<string, string>>({});

  const issuesQuery = useQuery({
    queryKey: ["seo-issues", websiteId, severityFilter, statusFilter],
    queryFn: () =>
      fetchSeoIssues(websiteId, {
        ...(severityFilter ? { severity: severityFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      }),
  });

  const statusMutation = useMutation({
    mutationFn: (issue: SeoIssueRecord) =>
      patchSeoIssue(issue.id, { status: draftStatuses[issue.id] ?? issue.status }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["seo-issues", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["seo-issues-top", websiteId] });
      await queryClient.invalidateQueries({ queryKey: ["latest-audit", websiteId] });
    },
  });

  function toggleExpanded(id: string): void {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const issues = issuesQuery.data?.items ?? [];

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}/websites/${websiteId}/technical`} className="text-sm text-muted-foreground hover:underline">
          ← Technical SEO dashboard
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">SEO Issue Inspector</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Every finding from audits and indexability checks — what is wrong, the technical evidence, how to fix it,
          and its workflow status.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <select aria-label="Filter by severity" className={inputClasses} value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
          <option value="">All severities</option>
          {["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Filter by status" className={inputClasses} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>{s.replace("_", " ")}</option>
          ))}
        </select>
      </div>

      {issuesQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading issues…</p>
      ) : issuesQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {issuesQuery.error instanceof Error ? issuesQuery.error.message : "Failed to load issues"}
        </p>
      ) : issues.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No issues match. Run a crawl and then a technical audit from the dashboard to generate findings.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-4 py-2 font-medium">Issue</th>
                <th className="px-4 py-2 font-medium">Page</th>
                <th className="px-4 py-2 font-medium">Severity</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Detected</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue) => {
                const expanded = expandedIds.has(issue.id);
                return (
                  <Fragment key={issue.id}>
                    <tr className="border-b last:border-0">
                      <td className="px-2 py-2">
                        <button
                          type="button"
                          aria-label={expanded ? "Collapse issue detail" : "Expand issue detail"}
                          onClick={() => toggleExpanded(issue.id)}
                          className="rounded p-0.5 hover:bg-accent"
                        >
                          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-4 py-2">
                        <span className="font-medium">{issue.title}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{issue.type}</span>
                      </td>
                      <td className="px-4 py-2 font-mono text-[13px]">{issue.page ? pathOf(issue.page.url) : "— (website-wide)"}</td>
                      <td className="px-4 py-2">
                        <Badge variant={severityVariant(issue.severity)}>{issue.severity}</Badge>
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={statusVariant(issue.status)}>{issue.status.replace("_", " ")}</Badge>
                      </td>
                      <td className="px-4 py-2 text-muted-foreground">{new Date(issue.detectedAt).toLocaleDateString()}</td>
                    </tr>
                    {expanded ? (
                      <tr className="border-b bg-muted/30 last:border-0">
                        <td />
                        <td colSpan={5} className="px-4 py-3">
                          <div className="max-w-3xl space-y-3">
                            <p className="whitespace-pre-line">{issue.description}</p>
                            <details open>
                              <summary className="cursor-pointer text-xs font-medium">Technical proof</summary>
                              <pre className="mt-1 overflow-x-auto rounded bg-background p-2 font-mono text-[11px]">
                                {JSON.stringify(issue.technicalProof, null, 2)}
                              </pre>
                            </details>
                            <p className="whitespace-pre-line">
                              <span className="font-medium">Proposed fix: </span>
                              {issue.solution}
                            </p>
                            {(issue.impact || issue.effort) && (
                              <p className="text-sm text-muted-foreground">
                                {issue.impact ? `Impact: ${issue.impact} ` : ""}
                                {issue.effort ? `Effort: ${issue.effort}` : ""}
                              </p>
                            )}
                            {issue.page ? (
                              <p className="break-all text-sm">
                                <span className="font-medium">URL: </span>
                                <span className="font-mono text-xs">{issue.page.url}</span>
                              </p>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-2">
                              <label htmlFor={`status-${issue.id}`} className="text-sm font-medium">Workflow status</label>
                              <select
                                id={`status-${issue.id}`}
                                className={inputClasses}
                                value={draftStatuses[issue.id] ?? issue.status}
                                onChange={(e) => setDraftStatuses((prev) => ({ ...prev, [issue.id]: e.target.value }))}
                              >
                                {STATUS_OPTIONS.map((s) => (
                                  <option key={s} value={s}>{s.replace("_", " ")}</option>
                                ))}
                              </select>
                              <Button
                                size="sm"
                                disabled={statusMutation.isPending}
                                onClick={() => statusMutation.mutate(issue)}
                              >
                                {statusMutation.isPending ? "Saving…" : "Save status"}
                              </Button>
                              {issue.assignee ? (
                                <span className="text-sm text-muted-foreground">Assignee: {issue.assignee.email}</span>
                              ) : null}
                            </div>
                            {statusMutation.isError ? (
                              <p className="text-xs text-destructive">
                                {statusMutation.error instanceof Error ? statusMutation.error.message : "Save failed"}
                              </p>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
