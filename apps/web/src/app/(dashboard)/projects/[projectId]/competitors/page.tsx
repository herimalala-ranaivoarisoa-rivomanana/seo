"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  crawlCompetitor,
  createCompetitor,
  fetchCompetitorCompare,
  fetchCompetitors,
  removeCompetitor,
} from "@/lib/api";

/**
 * Competitors view (Module 3): definitions, measured crawls of competitor
 * domains, and structure/positioning comparison — measured crawl data and
 * keyword-gap rows only; external estimates are explicitly unavailable.
 */
export default function CompetitorsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [type, setType] = useState("DIRECT");
  const [banner, setBanner] = useState<string | null>(null);

  const competitorsQuery = useQuery({ queryKey: ["competitors", projectId], queryFn: () => fetchCompetitors(projectId) });
  const compareQuery = useQuery({ queryKey: ["competitor-compare", projectId], queryFn: () => fetchCompetitorCompare(projectId) });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["competitors", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["competitor-compare", projectId] });
  };

  const createMutation = useMutation({
    mutationFn: () => createCompetitor(projectId, { name: name.trim(), domain: domain.trim(), type }),
    onSuccess: async () => {
      setName("");
      setDomain("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Create failed"),
  });
  const deleteMutation = useMutation({ mutationFn: (id: string) => removeCompetitor(id), onSuccess: invalidate });
  const crawlMutation = useMutation({
    mutationFn: (id: string) => crawlCompetitor(id),
    onSuccess: async () => {
      setBanner("Competitor crawl started — structure comparison updates once it completes (check the crawl visualizer for the shadow website).");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Crawl failed to start"),
  });

  const comparisons = compareQuery.data?.comparisons ?? [];

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Competitors</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Measured structure comparison from real crawls of competitor domains. External traffic/volume estimates are
          shown as unavailable until a data provider is connected — never fabricated.
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      <form
        className="grid gap-3 rounded-lg border bg-card p-4 shadow-sm md:grid-cols-[1fr_1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          createMutation.mutate();
        }}
      >
        <div className="space-y-1">
          <label htmlFor="comp-name" className="text-sm font-medium">Name</label>
          <Input id="comp-name" placeholder="e.g. Rival Store" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1">
          <label htmlFor="comp-domain" className="text-sm font-medium">Domain</label>
          <Input id="comp-domain" placeholder="rival.example.com" value={domain} onChange={(e) => setDomain(e.target.value)} />
        </div>
        <div className="space-y-1">
          <label htmlFor="comp-type" className="text-sm font-medium">Type</label>
          <select id="comp-type" className={inputClasses} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="DIRECT">Direct</option>
            <option value="INDIRECT">Indirect</option>
            <option value="ASPIRATIONAL">Aspirational</option>
          </select>
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={!name.trim() || !domain.trim() || createMutation.isPending}>
            {createMutation.isPending ? "Adding…" : "Add competitor"}
          </Button>
        </div>
      </form>

      {competitorsQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading competitors…</p>
      ) : (competitorsQuery.data ?? []).length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No competitors yet. Add one and crawl its domain to compare site structures.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Competitor</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Keyword gaps</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(competitorsQuery.data ?? []).map((competitor) => (
                <tr key={competitor.id} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <span className="font-medium">{competitor.name}</span>
                    <span className="block text-xs text-muted-foreground">{competitor.domain}</span>
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant="secondary">{competitor.type}</Badge>
                  </td>
                  <td className="px-4 py-2">{competitor._count?.keywordGaps ?? 0}</td>
                  <td className="px-4 py-2">
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" disabled={crawlMutation.isPending} onClick={() => crawlMutation.mutate(competitor.id)}>
                        Crawl domain
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={deleteMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`Remove competitor “${competitor.name}”?`)) deleteMutation.mutate(competitor.id);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {comparisons.map((comparison) => (
        <article key={comparison.competitor.id} className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">
            {comparison.competitor.name} <span className="text-sm font-normal text-muted-foreground">({comparison.competitor.domain}) — measured comparison</span>
          </h2>
          <div className="grid gap-4 md:grid-cols-2 text-sm">
            <div>
              <h3 className="mb-1 font-medium">Page-type structure (measured crawl)</h3>
              <table className="w-full">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1 pr-2 font-medium">Type</th>
                    <th className="py-1 pr-2 font-medium">You</th>
                    <th className="py-1 font-medium">Competitor</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set([...Object.keys(comparison.measured.structure.own.byType), ...Object.keys(comparison.measured.structure.competitor.byType)])]
                    .sort()
                    .map((type) => (
                      <tr key={type} className="border-t">
                        <td className="py-1 pr-2">{type}</td>
                        <td className="py-1 pr-2">{comparison.measured.structure.own.byType[type] ?? 0}</td>
                        <td className="py-1">{comparison.measured.structure.competitor.byType[type] ?? 0}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-muted-foreground">
                Pages measured: you {comparison.measured.structure.own.totalPages} · competitor {comparison.measured.structure.competitor.totalPages}
                {comparison.measured.structure.competitor.totalPages === 0 ? " (crawl this domain to populate)" : ""}
              </p>
              {comparison.measured.positioningGaps.length > 0 ? (
                <p className="mt-2">
                  <span className="font-medium">Positioning gaps (types they have, you lack): </span>
                  {comparison.measured.positioningGaps.join(", ")}
                </p>
              ) : null}
            </div>
            <div>
              <h3 className="mb-1 font-medium">Keyword gaps (measured table)</h3>
              {comparison.measured.keywordGaps.length === 0 ? (
                <p className="text-muted-foreground">No keyword gaps recorded yet.</p>
              ) : (
                <ul className="space-y-1">
                  {comparison.measured.keywordGaps.slice(0, 8).map((gap, index) => (
                    <li key={index}>
                      “{gap.keyword}” <Badge variant="outline">{gap.gapType}</Badge>{" "}
                      <span className="text-muted-foreground">
                        them #{gap.competitorPosition ?? "—"} · you #{gap.ourPosition ?? "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">{comparison.externalEstimatesNote}</p>
            </div>
          </div>
        </article>
      ))}
    </section>
  );
}
