"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { inputClasses } from "@/components/ui/input";
import {
  fetchCrawlGraph,
  fetchCrawlSessions,
  fetchCrawlTree,
  type CrawlGraphResponse,
  type CrawlTreeNode,
} from "@/lib/api";

type GraphNode = CrawlGraphResponse["nodes"][number];

function statusColor(status: number | null): string {
  if (status === null) return "#94a3b8";
  if (status >= 200 && status < 300) return "#059669";
  if (status >= 300 && status < 400) return "#d97706";
  return "#dc2626";
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** Recursive URL-tree renderer (path-segment hierarchy from the API). */
function TreeView({ nodes, depth = 0 }: { nodes: CrawlTreeNode[]; depth?: number }) {
  return (
    <ul className={depth === 0 ? "space-y-1" : "ml-5 space-y-1 border-l border-border pl-3"}>
      {nodes.map((node) => (
        <li key={node.id} className="text-sm">
          <span className="font-mono text-[13px]">{node.path}</span>{" "}
          <Badge variant={node.statusCode !== null && node.statusCode >= 400 ? "destructive" : "secondary"}>
            {node.statusCode ?? "—"}
          </Badge>
          {node.title ? <span className="ml-2 text-muted-foreground">{node.title}</span> : null}
          {node.children.length > 0 ? <TreeView nodes={node.children} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Interactive Crawl Visualizer (Module 1): path tree + depth-ring link
 * graph with depth/session filters and redirect-chain inspection.
 * Data comes from real crawl records — empty states are explicit until
 * the crawler (Phase 3) populates them.
 */
export default function CrawlVisualizerPage({ params }: { params: Promise<{ projectId: string; websiteId: string }> }) {
  const { projectId, websiteId } = use(params);
  const [view, setView] = useState<"tree" | "graph">("tree");
  const [maxDepth, setMaxDepth] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const sessionsQuery = useQuery({ queryKey: ["crawl-sessions", websiteId], queryFn: () => fetchCrawlSessions(websiteId) });
  const treeQuery = useQuery({ queryKey: ["crawl-tree", websiteId], queryFn: () => fetchCrawlTree(websiteId) });
  const graphQuery = useQuery({
    queryKey: ["crawl-graph", websiteId, maxDepth, sessionId],
    queryFn: () =>
      fetchCrawlGraph(websiteId, {
        ...(maxDepth !== "" ? { maxDepth: Number(maxDepth) } : {}),
        ...(sessionId ? { sessionId } : {}),
      }),
  });

  const graph = graphQuery.data;
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    if (!graph) return map;
    const width = 760;
    const height = 520;
    const center = { x: width / 2, y: height / 2 };
    const byDepth = new Map<number, GraphNode[]>();
    for (const node of graph.nodes) {
      const group = byDepth.get(node.depth) ?? [];
      group.push(node);
      byDepth.set(node.depth, group);
    }
    for (const [depth, group] of byDepth) {
      const radius = depth === 0 ? 0 : 60 + depth * 85;
      group.forEach((node, index) => {
        const angle = (index / Math.max(group.length, 1)) * Math.PI * 2 - Math.PI / 2;
        map.set(node.id, {
          x: depth === 0 ? center.x : center.x + radius * Math.cos(angle),
          y: depth === 0 ? center.y : center.y + radius * Math.sin(angle) * 0.72,
        });
      });
    }
    return map;
  }, [graph]);

  const selectedNode = useMemo(
    () => graph?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph, selectedNodeId],
  );

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Crawl Visualizer</h1>
        <p className="text-sm text-muted-foreground">
          Discovered URLs, crawl depth and the internal link graph. Redirect chains are inspectable per page.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="depth-filter" className="text-sm font-medium">Max depth</label>
          <select id="depth-filter" className={inputClasses} value={maxDepth} onChange={(e) => setMaxDepth(e.target.value)}>
            <option value="">All depths</option>
            <option value="0">0 (home only)</option>
            <option value="1">≤ 1</option>
            <option value="2">≤ 2</option>
            <option value="3">≤ 3</option>
            <option value="5">≤ 5</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="session-filter" className="text-sm font-medium">Crawl session</label>
          <select id="session-filter" className={inputClasses} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">Latest per page</option>
            {(sessionsQuery.data ?? []).map((session) => (
              <option key={session.id} value={session.id}>
                {new Date(session.createdAt).toLocaleString()} — {session.status} ({session._count?.results ?? 0} results)
              </option>
            ))}
          </select>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant={view === "tree" ? "default" : "outline"} size="sm" onClick={() => setView("tree")}>
            Tree
          </Button>
          <Button variant={view === "graph" ? "default" : "outline"} size="sm" onClick={() => setView("graph")}>
            Link graph
          </Button>
        </div>
      </div>

      {graphQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading crawl data…</p>
      ) : graphQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {graphQuery.error instanceof Error ? graphQuery.error.message : "Failed to load crawl graph"}
        </p>
      ) : graph && graph.summary.pages === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No crawl data yet for this website. The crawler (Phase 3) will populate this visualizer with discovered
          URLs, depths, internal links and redirect chains.
        </p>
      ) : graph ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {[
              { label: "Pages", value: graph.summary.pages },
              { label: "Internal links", value: graph.summary.internalLinks },
              { label: "Broken (4xx/5xx)", value: graph.summary.brokenPages },
              { label: "Redirected", value: graph.summary.redirectedPages },
              { label: "Orphans", value: graph.summary.orphanPages },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-2xl font-semibold">{card.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              {view === "tree" ? (
                treeQuery.isPending ? (
                  <p className="text-sm text-muted-foreground">Loading URL tree…</p>
                ) : treeQuery.data && treeQuery.data.roots.length > 0 ? (
                  <TreeView nodes={treeQuery.data.roots} />
                ) : (
                  <p className="text-sm text-muted-foreground">No tree data.</p>
                )
              ) : (
                <svg viewBox="0 0 760 520" className="h-auto w-full" role="img" aria-label="Internal link graph">
                  {graph.edges.map((edge) => {
                    const from = positions.get(edge.fromPageId);
                    const to = positions.get(edge.toPageId);
                    if (!from || !to) return null;
                    return (
                      <line
                        key={`${edge.fromPageId}->${edge.toPageId}`}
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke="#cbd5e1"
                        strokeWidth={1}
                      />
                    );
                  })}
                  {graph.nodes.map((node) => {
                    const pos = positions.get(node.id) ?? { x: 0, y: 0 };
                    const isSelected = node.id === selectedNodeId;
                    return (
                      <g key={node.id} onClick={() => setSelectedNodeId(node.id)} className="cursor-pointer">
                        <circle cx={pos.x} cy={pos.y} r={isSelected ? 13 : 10} fill={statusColor(node.statusCode)} stroke={isSelected ? "#0f172a" : "#fff"} strokeWidth={isSelected ? 3 : 1.5} />
                        <text x={pos.x} y={pos.y + 24} textAnchor="middle" fontSize={10} fill="#475569">
                          {pathOf(node.url).length > 22 ? `${pathOf(node.url).slice(0, 22)}…` : pathOf(node.url)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            <aside className="h-fit rounded-lg border bg-card p-4 shadow-sm">
              {selectedNode ? (
                <div className="space-y-3 text-sm">
                  <h2 className="font-mono text-[13px] font-medium break-all">{selectedNode.url}</h2>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant={selectedNode.statusCode !== null && selectedNode.statusCode >= 400 ? "destructive" : "secondary"}>
                      HTTP {selectedNode.statusCode ?? "—"}
                    </Badge>
                    <Badge variant="outline">Depth {selectedNode.depth}</Badge>
                    <Badge variant="outline">In: {selectedNode.inboundLinks}</Badge>
                    <Badge variant="outline">Out: {selectedNode.outboundLinks}</Badge>
                  </div>
                  {selectedNode.title ? <p>{selectedNode.title}</p> : null}
                  {selectedNode.canonicalUrl ? (
                    <p className="break-all">
                      <span className="font-medium">Canonical:</span> {selectedNode.canonicalUrl}
                    </p>
                  ) : null}
                  <div>
                    <h3 className="mb-1 font-medium">Redirect chain</h3>
                    {selectedNode.redirectChain.length === 0 ? (
                      <p className="text-muted-foreground">No redirects — served directly.</p>
                    ) : (
                      <ol className="list-decimal space-y-1 pl-5">
                        {selectedNode.redirectChain.map((hop, index) => (
                          <li key={index} className="break-all font-mono text-xs">
                            {hop.url}
                            {hop.statusCode !== undefined ? ` → ${hop.statusCode}` : ""}
                          </li>
                        ))}
                        {selectedNode.finalUrl ? (
                          <li className="break-all font-mono text-xs">
                            Final: {selectedNode.finalUrl}
                          </li>
                        ) : null}
                      </ol>
                    )}
                  </div>
                  <Link
                    href={`/projects/${projectId}/websites/${websiteId}/indexability`}
                    className="inline-block text-primary hover:underline"
                  >
                    Open in Indexability Inspector →
                  </Link>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {view === "graph"
                    ? "Click a node in the graph to inspect its status, canonical and redirect chain."
                    : "Switch to the link graph view and click a node to inspect its redirect chain."}
                </p>
              )}
            </aside>
          </div>
        </>
      ) : null}
    </section>
  );
}
