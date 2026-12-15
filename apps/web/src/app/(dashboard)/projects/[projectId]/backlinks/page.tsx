"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  detectLostBacklinks,
  fetchBacklinkOverview,
  fetchBacklinks,
  importBacklinks,
} from "@/lib/api";

/**
 * Backlinks view (Module 3): CSV/API import, referring-domain and anchor
 * analytics from imported rows only, and operator-driven lost-link
 * detection. No live provider is connected, so nothing here is fabricated.
 */
export default function BacklinksPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [csvText, setCsvText] = useState("");
  const [liveText, setLiveText] = useState("");
  const [banner, setBanner] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");

  const overviewQuery = useQuery({ queryKey: ["backlink-overview", projectId], queryFn: () => fetchBacklinkOverview(projectId) });
  const listQuery = useQuery({
    queryKey: ["backlinks", projectId, statusFilter],
    queryFn: () => fetchBacklinks(projectId, statusFilter || undefined),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["backlink-overview", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["backlinks", projectId] });
  };

  const importMutation = useMutation({
    mutationFn: (rows: Array<{ sourceUrl: string; targetUrl: string; anchorText?: string; linkType?: string }>) =>
      importBacklinks(projectId, { source: "csv", rows }),
    onSuccess: async (result) => {
      setBanner(`Import complete — ${result.imported} new, ${result.updated} updated (of ${result.requested} rows).`);
      setCsvText("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Import failed"),
  });

  const lostMutation = useMutation({
    mutationFn: (urls: string[]) => detectLostBacklinks(projectId, urls),
    onSuccess: async (result) => {
      setBanner(`Lost-link check: ${result.markedLost} marked lost, ${result.stillActive} still active (of ${result.checked} checked).`);
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Lost-link detection failed"),
  });

  function parseCsv(text: string): Array<{ sourceUrl: string; targetUrl: string; anchorText?: string; linkType?: string }> {
    const rows: Array<{ sourceUrl: string; targetUrl: string; anchorText?: string; linkType?: string }> = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(",").map((p) => p.trim());
      const [sourceUrl, targetUrl, anchorText, linkType] = parts as [string, string, string?, string?];
      if (!sourceUrl?.startsWith("http") || !targetUrl?.startsWith("http")) continue;
      rows.push({
        sourceUrl,
        targetUrl,
        ...(anchorText ? { anchorText } : {}),
        ...(linkType ? { linkType } : {}),
      });
    }
    return rows;
  }

  const overview = overviewQuery.data;
  const anchorChart = (overview?.topAnchors ?? []).slice(0, 8).map((a) => ({
    anchor: a.anchor.length > 18 ? `${a.anchor.slice(0, 18)}…` : a.anchor,
    count: a.count,
  }));

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Backlinks</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Import backlinks via CSV (source URL, target URL, anchor text, link type per line). Analytics are computed
          from imported rows only — no live provider is connected, so nothing here is fabricated.
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {overviewQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading backlink analytics…</p>
      ) : overview ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: "Backlinks", value: overview.totalBacklinks },
              { label: "Referring domains", value: overview.referringDomains },
              { label: "Active", value: overview.activeBacklinks },
              { label: "Lost", value: overview.lostBacklinks },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {overview.note} Link types — follow: {overview.byLinkType["DOFOLLOW"] ?? 0} · nofollow: {overview.byLinkType["NOFOLLOW"] ?? 0} · sponsored:{" "}
            {overview.byLinkType["SPONSORED"] ?? 0} · ugc: {overview.byLinkType["UGC"] ?? 0}
            {overview.averageDomainAuthority !== null ? ` · avg. domain authority ${overview.averageDomainAuthority}` : ""}
          </p>

          {anchorChart.length > 0 ? (
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <h2 className="mb-2 font-medium">Top anchor texts</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={anchorChart} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis type="number" allowDecimals={false} />
                    <YAxis type="category" dataKey="anchor" width={150} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2563eb" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Import CSV rows</h2>
          <p className="mb-2 text-xs text-muted-foreground">
            One backlink per line: <code>sourceUrl,targetUrl,anchorText,linkType</code> (anchor/type optional; type ∈ DOFOLLOW,
            NOFOLLOW, UGC, SPONSORED).
          </p>
          <textarea
            aria-label="CSV backlink rows"
            className="h-36 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder={"https://referrer.example.com/post,https://yoursite.example.com/,our product,DOFOLLOW"}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
          />
          <Button
            className="mt-2"
            disabled={importMutation.isPending}
            onClick={() => {
              const rows = parseCsv(csvText);
              if (rows.length === 0) {
                setBanner("No valid rows found — each line needs source and target URLs starting with http.");
                return;
              }
              importMutation.mutate(rows);
            }}
          >
            {importMutation.isPending ? "Importing…" : "Import rows"}
          </Button>
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Detect lost links</h2>
          <p className="mb-2 text-xs text-muted-foreground">
            Paste the currently-live source URLs (one per line, e.g. from a fresh provider export). Active backlinks
            absent from this list will be marked LOST — the system never invents liveness.
          </p>
          <textarea
            aria-label="Live source URLs"
            className="h-36 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder={"https://referrer.example.com/still-live"}
            value={liveText}
            onChange={(e) => setLiveText(e.target.value)}
          />
          <Button
            className="mt-2"
            variant="outline"
            disabled={lostMutation.isPending}
            onClick={() => {
              const urls = liveText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("http"));
              if (urls.length === 0) {
                setBanner("Paste at least one live source URL — refusing to mark everything lost.");
                return;
              }
              lostMutation.mutate(urls);
            }}
          >
            {lostMutation.isPending ? "Checking…" : "Mark missing as lost"}
          </Button>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Backlinks</h2>
          <select
            aria-label="Filter by status"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="LOST">Lost</option>
            <option value="NEW">New</option>
          </select>
        </div>
        {listQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading backlinks…</p>
        ) : (listQuery.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No backlinks imported yet — use the CSV import above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Source</th>
                  <th className="px-3 py-2 font-medium">Anchor</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {(listQuery.data?.items ?? []).map((backlink) => (
                  <tr key={backlink.id} className="border-b last:border-0">
                    <td className="max-w-64 truncate px-3 py-2 font-mono text-xs">{backlink.sourceUrl}</td>
                    <td className="px-3 py-2">{backlink.anchorText ?? "—"}</td>
                    <td className="px-3 py-2">
                      <Badge variant="outline">{backlink.linkType}</Badge>
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={backlink.status === "LOST" ? "destructive" : "success"}>{backlink.status}</Badge>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{new Date(backlink.lastSeen).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
