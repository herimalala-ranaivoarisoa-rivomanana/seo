"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  createEntity,
  createEntityRelationship,
  extractEntities,
  fetchEntities,
  fetchEntityConsistency,
  fetchEntityGraph,
  fetchEntityMentions,
  fetchWebsites,
  removeEntityRelationship,
  type EntityRecord,
} from "@/lib/api";

const ENTITY_TYPES = ["ORGANIZATION", "BRAND", "PRODUCT", "PERSON", "SOFTWARE", "SERVICE", "INDUSTRY", "LOCATION"] as const;

const TYPE_COLORS: Record<string, string> = {
  ORGANIZATION: "#2563eb",
  BRAND: "#7c3aed",
  PRODUCT: "#059669",
  PERSON: "#d97706",
  SOFTWARE: "#0891b2",
  SERVICE: "#db2777",
  INDUSTRY: "#64748b",
  LOCATION: "#65a30d",
};

/**
 * Entity Registry & Knowledge Graph (Module 4): registry CRUD, extraction
 * from crawled structured data, an interactive SVG knowledge graph,
 * relationship editing, consistency alerts and Schema.org alignment
 * (sameAs / Wikidata identifiers).
 */
export default function EntitiesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<string>("ORGANIZATION");
  const [sameAsText, setSameAsText] = useState("");
  const [wikidata, setWikidata] = useState("");
  const [extractWebsiteId, setExtractWebsiteId] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [relFromId, setRelFromId] = useState("");
  const [relToId, setRelToId] = useState("");
  const [relType, setRelType] = useState("relatedTo");

  const entitiesQuery = useQuery({ queryKey: ["entities", projectId], queryFn: () => fetchEntities(projectId) });
  const graphQuery = useQuery({ queryKey: ["entity-graph", projectId], queryFn: () => fetchEntityGraph(projectId) });
  const consistencyQuery = useQuery({ queryKey: ["entity-consistency", projectId], queryFn: () => fetchEntityConsistency(projectId) });
  const websitesQuery = useQuery({ queryKey: ["websites", projectId], queryFn: () => fetchWebsites(projectId) });
  const mentionsQuery = useQuery({
    queryKey: ["entity-mentions", selectedEntityId],
    queryFn: () => fetchEntityMentions(selectedEntityId as string),
    enabled: Boolean(selectedEntityId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["entities", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["entity-graph", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["entity-consistency", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["entity-mentions", selectedEntityId] });
  };

  const createMutation = useMutation({
    mutationFn: () => {
      const sameAs = sameAsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      return createEntity(projectId, {
        name: name.trim(),
        type,
        ...((sameAs.length > 0 || wikidata.trim()) ? {
          identifiers: {
            ...(sameAs.length > 0 ? { sameAs } : {}),
            ...(wikidata.trim() ? { wikidata: wikidata.trim() } : {}),
          },
        } : {}),
      });
    },
    onSuccess: async () => {
      setName("");
      setSameAsText("");
      setWikidata("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Entity creation failed"),
  });

  const extractMutation = useMutation({
    mutationFn: () => extractEntities(extractWebsiteId),
    onSuccess: async (result) => {
      setBanner(
        `Extraction complete — ${result.entitiesFound} entitie(s) found in structured data, ${result.mentionsCreated} new mention(s) recorded.`,
      );
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Extraction failed"),
  });

  const createRelMutation = useMutation({
    mutationFn: () => createEntityRelationship(relFromId, { toEntityId: relToId, type: relType.trim() || "relatedTo" }),
    onSuccess: async () => {
      setBanner("Relationship added to the knowledge graph.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Relationship creation failed"),
  });

  const deleteRelMutation = useMutation({
    mutationFn: (id: string) => removeEntityRelationship(id),
    onSuccess: invalidate,
  });

  const graph = graphQuery.data;
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    if (!graph) return map;
    const cx = 380;
    const cy = 220;
    graph.nodes.forEach((node, index) => {
      if (graph.nodes.length === 1) {
        map.set(node.id, { x: cx, y: cy });
        return;
      }
      const angle = (index / graph.nodes.length) * Math.PI * 2 - Math.PI / 2;
      const radius = 150;
      map.set(node.id, { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) * 0.72 });
    });
    return map;
  }, [graph]);

  const nodeById = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const entities: EntityRecord[] = entitiesQuery.data ?? [];

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Entity Registry & Knowledge Graph</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Organizations, brands, products, people, software, services, industries and locations — extracted from
          structured data, tracked across pages, and aligned with verifiable identifiers (sameAs / Wikidata).
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          className="space-y-3 rounded-lg border bg-card p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <h2 className="font-medium">Register entity</h2>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="entity-name" className="text-sm font-medium">Name</label>
              <Input id="entity-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Corporation" />
            </div>
            <div className="space-y-1">
              <label htmlFor="entity-type" className="text-sm font-medium">Type</label>
              <select id="entity-type" className={inputClasses} value={type} onChange={(e) => setType(e.target.value)}>
                {ENTITY_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="entity-sameas" className="text-sm font-medium">sameAs URLs (one per line)</label>
            <textarea
              id="entity-sameas"
              className="h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              value={sameAsText}
              onChange={(e) => setSameAsText(e.target.value)}
              placeholder={"https://www.wikidata.org/wiki/Q12345\nhttps://www.linkedin.com/company/acme"}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="entity-wikidata" className="text-sm font-medium">Wikidata ID (optional)</label>
            <Input id="entity-wikidata" value={wikidata} onChange={(e) => setWikidata(e.target.value)} placeholder="Q12345" />
          </div>
          <Button type="submit" disabled={!name.trim() || createMutation.isPending}>
            {createMutation.isPending ? "Registering…" : "Register entity"}
          </Button>
        </form>

        <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="font-medium">Extract from crawled structured data</h2>
          <p className="text-sm text-muted-foreground">
            Pulls Organization/Product/Person/Software/Service entities (and brand relations) from the structured
            data collected during crawls, records page mentions, and builds co-occurrence edges.
          </p>
          <div className="flex gap-2">
            <select aria-label="Website to extract from" className={inputClasses} value={extractWebsiteId} onChange={(e) => setExtractWebsiteId(e.target.value)}>
              <option value="">Select a website…</option>
              {(websitesQuery.data ?? []).map((website) => (
                <option key={website.id} value={website.id}>{website.name} — {website.url}</option>
              ))}
            </select>
            <Button variant="outline" disabled={!extractWebsiteId || extractMutation.isPending} onClick={() => extractMutation.mutate()}>
              {extractMutation.isPending ? "Extracting…" : "Extract entities"}
            </Button>
          </div>

          <h3 className="pt-2 font-medium">Consistency alerts</h3>
          {consistencyQuery.isPending ? (
            <p className="text-sm text-muted-foreground">Checking registry…</p>
          ) : (consistencyQuery.data?.alerts ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No consistency issues detected.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {(consistencyQuery.data?.alerts ?? []).map((alert, index) => (
                <li key={index} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={alert.severity === "MEDIUM" ? "warning" : "secondary"}>{alert.severity}</Badge>
                    <span className="font-mono text-xs">{alert.type}</span>
                    {alert.entityName ? <span className="font-medium">{alert.entityName}</span> : null}
                  </div>
                  <p className="mt-1">{alert.description}</p>
                  <p className="mt-1 text-muted-foreground">
                    <span className="font-medium text-foreground">Suggested fix: </span>
                    {alert.suggestion}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Knowledge graph */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Knowledge graph</h2>
        {graphQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading graph…</p>
        ) : !graph || graph.nodes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No entities yet — register one above or extract from a crawled website.</p>
        ) : (
          <svg viewBox="0 0 760 440" className="h-auto w-full" role="img" aria-label="Entity knowledge graph">
            {graph.edges.map((edge) => {
              const from = positions.get(edge.fromEntityId);
              const to = positions.get(edge.toEntityId);
              if (!from || !to) return null;
              return (
                <g key={edge.id}>
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#cbd5e1" strokeWidth={1.5} />
                  <text
                    x={(from.x + to.x) / 2}
                    y={(from.y + to.y) / 2 - 4}
                    textAnchor="middle"
                    fontSize={9}
                    fill="#64748b"
                  >
                    {edge.type}
                  </text>
                </g>
              );
            })}
            {graph.nodes.map((node) => {
              const pos = positions.get(node.id) ?? { x: 0, y: 0 };
              const isSelected = node.id === selectedEntityId;
              return (
                <g key={node.id} onClick={() => setSelectedEntityId(node.id)} className="cursor-pointer">
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={isSelected ? 17 : 14}
                    fill={TYPE_COLORS[node.type] ?? "#94a3b8"}
                    stroke={isSelected ? "#0f172a" : "#fff"}
                    strokeWidth={isSelected ? 3 : 1.5}
                  />
                  <text x={pos.x} y={pos.y + 30} textAnchor="middle" fontSize={11} fill="#334155">
                    {node.name.length > 22 ? `${node.name.slice(0, 22)}…` : node.name}
                  </text>
                  <text x={pos.x} y={pos.y + 43} textAnchor="middle" fontSize={9} fill="#94a3b8">
                    {node.type} · {node.mentionCount} mention(s)
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {/* Relationship editor */}
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
          <div className="space-y-1">
            <label htmlFor="rel-from" className="text-sm font-medium">From</label>
            <select id="rel-from" className={inputClasses} value={relFromId} onChange={(e) => setRelFromId(e.target.value)}>
              <option value="">Select entity…</option>
              {entities.map((entity) => (
                <option key={entity.id} value={entity.id}>{entity.name} ({entity.type})</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="rel-type" className="text-sm font-medium">Relationship</label>
            <Input id="rel-type" className="w-36" value={relType} onChange={(e) => setRelType(e.target.value)} placeholder="owns, produces, locatedIn…" />
          </div>
          <div className="space-y-1">
            <label htmlFor="rel-to" className="text-sm font-medium">To</label>
            <select id="rel-to" className={inputClasses} value={relToId} onChange={(e) => setRelToId(e.target.value)}>
              <option value="">Select entity…</option>
              {entities.map((entity) => (
                <option key={entity.id} value={entity.id}>{entity.name} ({entity.type})</option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            disabled={!relFromId || !relToId || createRelMutation.isPending}
            onClick={() => createRelMutation.mutate()}
          >
            Add relationship
          </Button>
          </div>
        {(graph?.edges ?? []).length > 0 ? (
          <ul className="mt-2 space-y-1 text-sm">
            {(graph?.edges ?? []).map((edge) => (
              <li key={edge.id} className="flex items-center gap-2">
                <span>
                  <strong>{nodeById.get(edge.fromEntityId)?.name ?? edge.fromEntityId}</strong> —{edge.type}→{" "}
                  <strong>{nodeById.get(edge.toEntityId)?.name ?? edge.toEntityId}</strong>
                </span>
                <Button variant="ghost" size="sm" disabled={deleteRelMutation.isPending} onClick={() => deleteRelMutation.mutate(edge.id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* Registry list + selected entity mentions */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Registry ({entities.length})</h2>
          {entitiesQuery.isPending ? (
            <p className="text-sm text-muted-foreground">Loading entities…</p>
          ) : entities.length === 0 ? (
            <p className="text-sm text-muted-foreground">No entities registered yet.</p>
          ) : (
            <ul className="divide-y text-sm">
              {entities.map((entity) => (
                <li key={entity.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 py-2 text-left"
                    onClick={() => setSelectedEntityId(entity.id)}
                  >
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: TYPE_COLORS[entity.type] ?? "#94a3b8" }} />
                    <span className="font-medium">{entity.name}</span>
                    <Badge variant="outline">{entity.type}</Badge>
                    <span className="text-xs text-muted-foreground">{entity._count?.mentions ?? 0} mention(s)</span>
                    {entity.identifiers?.sameAs?.length ? (
                      <span className="text-xs text-emerald-700">sameAs ✓</span>
                    ) : (
                      <span className="text-xs text-amber-700">no sameAs</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="mb-2 font-medium">Mentions {selectedEntityId ? `— ${nodeById.get(selectedEntityId)?.name ?? ""}` : ""}</h2>
          {!selectedEntityId ? (
            <p className="text-sm text-muted-foreground">Select an entity (list or graph node) to see where it is mentioned.</p>
          ) : mentionsQuery.isPending ? (
            <p className="text-sm text-muted-foreground">Loading mentions…</p>
          ) : (mentionsQuery.data?.items ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No mentions recorded for this entity yet — run extraction or record one manually via the API.</p>
          ) : (
            <ul className="divide-y text-sm">
              {(mentionsQuery.data?.items ?? []).map((mention) => (
                <li key={mention.id} className="py-2">
                  <span className="break-all font-mono text-xs">{mention.sourceUrl}</span>
                  {mention.sentiment ? (
                    <Badge variant="outline" className="ml-2">{mention.sentiment}</Badge>
                  ) : null}
                  <span className="block text-xs text-muted-foreground">
                    Detected {new Date(mention.detectedAt).toLocaleString()}
                    {mention.mentionText ? ` · “${mention.mentionText}”` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
