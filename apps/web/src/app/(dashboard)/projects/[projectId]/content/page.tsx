"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  createContentCluster,
  fetchClusterAuthority,
  fetchContentBriefs,
  fetchContentClusters,
  fetchEditorialCalendar,
  fetchKeywords,
  generateContentBrief,
  patchContentBrief,
} from "@/lib/api";

/**
 * Content Strategy planner (Module 3): thematic clusters with measured
 * topic authority, intent-aware brief generation from keywords, and the
 * editorial calendar grouped by due date.
 */
export default function ContentPlannerPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [clusterName, setClusterName] = useState("");
  const [briefKeywordId, setBriefKeywordId] = useState("");
  const [briefDueDate, setBriefDueDate] = useState("");
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [banner, setBanner] = useState<string | null>(null);

  const clustersQuery = useQuery({ queryKey: ["content-clusters", projectId], queryFn: () => fetchContentClusters(projectId) });
  const authorityQuery = useQuery({ queryKey: ["cluster-authority", projectId], queryFn: () => fetchClusterAuthority(projectId) });
  const briefsQuery = useQuery({ queryKey: ["content-briefs", projectId], queryFn: () => fetchContentBriefs(projectId) });
  const keywordsQuery = useQuery({ queryKey: ["keywords-all", projectId], queryFn: () => fetchKeywords(projectId) });
  const calendarQuery = useQuery({
    queryKey: ["editorial-calendar", projectId, calendarMonth],
    queryFn: () => fetchEditorialCalendar(projectId, calendarMonth),
  });

  const invalidateAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["content-clusters", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["cluster-authority", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["content-briefs", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["editorial-calendar", projectId] });
  };

  const createClusterMutation = useMutation({
    mutationFn: () => createContentCluster(projectId, { name: clusterName.trim() }),
    onSuccess: async () => {
      setClusterName("");
      await invalidateAll();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Cluster creation failed"),
  });

  const generateMutation = useMutation({
    mutationFn: () =>
      generateContentBrief(projectId, {
        keywordId: briefKeywordId,
        ...(briefDueDate ? { dueDate: briefDueDate } : {}),
      }),
    onSuccess: async (brief) => {
      setBanner(`Brief generated for “${brief.title}” (${brief.targetWordCount ?? "—"} words target, ${brief.searchIntent}).`);
      await invalidateAll();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Brief generation failed"),
  });

  const statusMutation = useMutation({
    mutationFn: (args: { id: string; status: string }) => patchContentBrief(args.id, { status: args.status }),
    onSuccess: invalidateAll,
  });

  const authorityById = new Map((authorityQuery.data?.clusters ?? []).map((c) => [c.clusterId, c]));

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Content Strategy Planner</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Thematic clusters, measured topic authority, intent-aware briefs and the editorial calendar.
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Thematic clusters</h2>
          <div className="mb-3 flex gap-2">
            <Input placeholder="Cluster name (e.g. SEO Basics)" value={clusterName} onChange={(e) => setClusterName(e.target.value)} />
            <Button variant="outline" disabled={!clusterName.trim() || createClusterMutation.isPending} onClick={() => createClusterMutation.mutate()}>
              Create
            </Button>
          </div>
          {clustersQuery.isPending ? (
            <p className="text-sm text-muted-foreground">Loading clusters…</p>
          ) : (clustersQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No clusters yet. Create one to group topics and track authority.</p>
          ) : (
            <ul className="divide-y text-sm">
              {(clustersQuery.data ?? []).map((cluster) => {
                const authority = authorityById.get(cluster.id);
                return (
                  <li key={cluster.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium">{cluster.name}</span>
                    {cluster.targetKeyword ? <Badge variant="secondary">“{cluster.targetKeyword.term}”</Badge> : null}
                    {cluster.group ? <Badge variant="outline">{cluster.group.name}</Badge> : null}
                    {authority ? (
                      authority.authorityScore !== null ? (
                        <Badge variant="default">Authority {authority.authorityScore}/100</Badge>
                      ) : (
                        <Badge variant="outline" title={authority.authorityNote}>No ranking data</Badge>
                      )
                    ) : null}
                    <span className="text-xs text-muted-foreground">{cluster._count?.briefs ?? 0} brief(s)</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Generate brief from keyword</h2>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Keyword for brief" className={inputClasses} value={briefKeywordId} onChange={(e) => setBriefKeywordId(e.target.value)}>
              <option value="">Select a keyword…</option>
              {(keywordsQuery.data?.items ?? []).map((keyword) => (
                <option key={keyword.id} value={keyword.id}>
                  {keyword.term} ({keyword.intent})
                </option>
              ))}
            </select>
            <Input type="date" aria-label="Due date" className="w-44" value={briefDueDate} onChange={(e) => setBriefDueDate(e.target.value)} />
            <Button disabled={!briefKeywordId || generateMutation.isPending} onClick={() => generateMutation.mutate()}>
              {generateMutation.isPending ? "Generating…" : "Generate brief"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Outline, word-count target and internal-link suggestions are derived from the keyword's search intent.
          </p>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Editorial calendar</h2>
          <Input type="month" aria-label="Calendar month" className="w-44" value={calendarMonth} onChange={(e) => setCalendarMonth(e.target.value)} />
        </div>
        {calendarQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading calendar…</p>
        ) : calendarQuery.data && calendarQuery.data.total > 0 ? (
          <div className="space-y-3">
            {Object.entries(calendarQuery.data.byDate).map(([date, items]) => (
              <div key={date}>
                <h3 className="text-sm font-medium">{date}</h3>
                <ul className="mt-1 space-y-1 text-sm">
                  {items.map((brief) => (
                    <li key={brief.id} className="flex flex-wrap items-center gap-2">
                      <span>{brief.title}</span>
                      <Badge variant="secondary">{brief.searchIntent}</Badge>
                      <Badge variant="outline">{brief.status.replace("_", " ")}</Badge>
                      <span className="text-xs text-muted-foreground">{brief.targetWordCount ?? "—"} words</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing scheduled for {calendarMonth}. Generate a brief with a due date.</p>
        )}
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Briefs</h2>
        {briefsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading briefs…</p>
        ) : (briefsQuery.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No briefs yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {(briefsQuery.data?.items ?? []).map((brief) => (
              <li key={brief.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{brief.title}</span>
                  <Badge variant="secondary">{brief.searchIntent}</Badge>
                  <Badge variant="outline">{brief.cluster?.name ?? "No cluster"}</Badge>
                  <select
                    aria-label={`Status for ${brief.title}`}
                    className="ml-auto h-8 rounded-md border border-input bg-background px-2 text-xs"
                    value={brief.status}
                    onChange={(e) => statusMutation.mutate({ id: brief.id, status: e.target.value })}
                  >
                    {["IDEA", "RESEARCHING", "BRIEF_READY", "IN_PRODUCTION", "PUBLISHED"].map((s) => (
                      <option key={s} value={s}>{s.replace("_", " ")}</option>
                    ))}
                  </select>
                </div>
                {Array.isArray(brief.outline) && brief.outline.length > 0 ? (
                  <p className="text-muted-foreground">Outline: {(brief.outline as string[]).join(" · ")}</p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Target {brief.targetWordCount ?? "—"} words
                  {brief.dueDate ? ` · Due ${brief.dueDate.slice(0, 10)}` : ""}
                  {brief.publishedUrl ? ` · Published: ${brief.publishedUrl}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
