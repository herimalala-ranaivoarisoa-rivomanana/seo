"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { callMcpTool, fetchMcpTools, type McpToolView } from "@/lib/api";

/**
 * MCP Tools Explorer (Module 6): interactive inspector over the five internal
 * MCP servers. Shows Zod-derived input schemas, read/write scopes and the
 * RBAC permission matrix (permission → tools), and can execute a tool under
 * the caller's own permissions.
 */
export default function McpToolsExplorerPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<McpToolView | null>(null);
  const [argsText, setArgsText] = useState("{}");
  const [callError, setCallError] = useState<string | null>(null);
  const [callResult, setCallResult] = useState<string | null>(null);

  const toolsQuery = useQuery({ queryKey: ["mcp-tools"], queryFn: fetchMcpTools });

  const allTools = useMemo(
    () =>
      (toolsQuery.data?.servers ?? []).flatMap((s) =>
        s.tools.map((tool) => ({ ...tool, server: s.server })),
      ),
    [toolsQuery.data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allTools;
    return allTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.requiredPermissions.some((p) => p.toLowerCase().includes(q)),
    );
  }, [allTools, search]);

  const permissionMatrix = useMemo(() => {
    const matrix = new Map<string, string[]>();
    for (const tool of allTools) {
      for (const permission of tool.requiredPermissions) {
        const list = matrix.get(permission) ?? [];
        list.push(tool.name);
        matrix.set(permission, list);
      }
    }
    return [...matrix.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [allTools]);

  const callMutation = useMutation({
    mutationFn: (args: Record<string, unknown>) => callMcpTool(selected?.name as string, args),
    onSuccess: (res) => {
      setCallError(null);
      setCallResult(JSON.stringify(res, null, 2));
    },
    onError: (err) => {
      setCallResult(null);
      setCallError(
        err instanceof Error
          ? `${err.message} — check that your role holds the tool's permissions and that the JSON arguments match the schema.`
          : "Tool call failed",
      );
    },
  });

  const handleCall = () => {
    setCallError(null);
    setCallResult(null);
    try {
      const parsed = JSON.parse(argsText) as Record<string, unknown>;
      callMutation.mutate(parsed);
    } catch {
      setCallError("Arguments must be valid JSON matching the input schema shown below.");
    }
  };

  return (
    <div className="mx-auto max-w-6xl p-6 space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">
          <Link href={`/projects/${projectId}`} className="hover:underline">← Project</Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold">AI &amp; Automation — MCP Tools Explorer</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Five internal MCP servers (Crawler, Search Console, Keywords, CMS, Analytics) expose {toolsQuery.data?.totalTools ?? 20}{" "}
          tools with strict Zod input/output schemas. Read tools never mutate state; write tools are permission-gated and
          audit-logged, and CMS mutations only ever <em>propose</em> changes behind human approval.
        </p>
        <Input className="mt-3 max-w-md" placeholder="Filter by tool name, description or permission…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </header>

      {toolsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading tool catalog…</p> : null}
      {toolsQuery.error ? (
        <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Could not load the MCP catalog ({toolsQuery.error instanceof Error ? toolsQuery.error.message : "request failed"}). The
          catalog endpoint requires the agent:read permission.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Tools ({filtered.length})</h2>
          {(toolsQuery.data?.servers ?? []).map((group) => {
            const visible = filtered.filter((t) => t.server === group.server);
            if (visible.length === 0) return null;
            return (
              <div key={group.server} className="space-y-2">
                <h3 className="text-sm font-medium text-muted-foreground">{group.server}</h3>
                {visible.map((tool) => (
                  <button
                    key={tool.name}
                    type="button"
                    onClick={() => {
                      setSelected(tool);
                      setCallResult(null);
                      setCallError(null);
                    }}
                    className={`block w-full rounded-md border p-3 text-left hover:bg-muted/40 ${selected?.name === tool.name ? "border-primary bg-muted/50" : ""}`}
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <code className="font-medium">{tool.name}</code>
                      <Badge variant={tool.scope === "write" ? "destructive" : "secondary"}>{tool.scope}</Badge>
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">{tool.description}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      requires: {tool.requiredPermissions.join(", ")}
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Schema inspector &amp; try-it</h2>
          {selected ? (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-base font-semibold">{selected.name}</code>
                <Badge variant={selected.scope === "write" ? "destructive" : "secondary"}>{selected.scope}</Badge>
                <span className="text-xs text-muted-foreground">requires {selected.requiredPermissions.join(", ")}</span>
              </div>
              <p className="text-sm text-muted-foreground">{selected.description}</p>
              <div>
                <p className="text-sm font-medium">Input schema (generated from the tool&apos;s Zod schema)</p>
                <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted/40 p-3 text-xs">{JSON.stringify(selected.inputSchema, null, 2)}</pre>
              </div>
              <div>
                <p className="text-sm font-medium">Arguments (JSON)</p>
                <textarea
                  className="mt-1 h-32 w-full rounded-md border p-2 font-mono text-xs"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                />
                <Button className="mt-2" size="sm" disabled={callMutation.isPending} onClick={handleCall}>
                  {callMutation.isPending ? "Calling…" : "Call tool with my permissions"}
                </Button>
              </div>
              {callError ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{callError}</p> : null}
              {callResult ? <pre className="max-h-96 overflow-auto rounded-md bg-muted/40 p-3 text-xs">{callResult}</pre> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Select a tool on the left to inspect its schema and try a call.</p>
          )}

          <div className="rounded-lg border p-4">
            <h3 className="font-medium">RBAC permission matrix</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              A caller (user or agent) must hold <strong>all</strong> listed permissions for a tool; missing permissions fail
              closed with 403 before any data access. Agents receive the least-privilege union of their catalog tools.
            </p>
            <ul className="mt-3 space-y-1 text-sm">
              {permissionMatrix.map(([permission, tools]) => (
                <li key={permission} className="flex flex-wrap gap-x-2">
                  <code className="font-medium">{permission}</code>
                  <span className="text-muted-foreground">→ {tools.join(", ")}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
