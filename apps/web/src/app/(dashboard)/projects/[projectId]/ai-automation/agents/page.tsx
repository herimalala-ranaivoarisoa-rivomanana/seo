"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  connectLlmProvider,
  disconnectLlmProvider,
  fetchAgentExecution,
  fetchAgentExecutions,
  fetchLlmProviders,
  fetchProjectAgents,
  fetchWebsites,
  pingLlmProvider,
  triggerAgent,
} from "@/lib/api";

/**
 * AI Agents view (Module 6): the 7 specialized SEO agents, LLM model-routing
 * configuration (encrypted credentials + live ping), manual execution trigger
 * and a step-by-step tool-call trace viewer fed by persisted AgentExecution data.
 */
export default function AiAgentsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedAgentType, setSelectedAgentType] = useState<string | null>(null);
  const [websiteId, setWebsiteId] = useState("");
  const [providerHint, setProviderHint] = useState("");
  const [modelHint, setModelHint] = useState("");
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [connectProviderId, setConnectProviderId] = useState("OPENROUTER");
  const [connectApiKey, setConnectApiKey] = useState("");
  const [connectModel, setConnectModel] = useState("");
  const [connectBaseUrl, setConnectBaseUrl] = useState("");

  const agentsQuery = useQuery({ queryKey: ["agents", projectId], queryFn: () => fetchProjectAgents(projectId) });
  const websitesQuery = useQuery({ queryKey: ["websites", projectId], queryFn: () => fetchWebsites(projectId) });
  const providersQuery = useQuery({ queryKey: ["llm-providers"], queryFn: fetchLlmProviders });
  const executionsQuery = useQuery({
    queryKey: ["agent-executions", projectId],
    queryFn: () => fetchAgentExecutions(projectId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((e) => e.status === "PENDING" || e.status === "RUNNING") ? 3_000 : false;
    },
  });
  const executionDetailQuery = useQuery({
    queryKey: ["agent-execution", selectedExecutionId],
    queryFn: () => fetchAgentExecution(selectedExecutionId as string),
    enabled: Boolean(selectedExecutionId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["agent-executions", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["llm-providers"] });
  };

  const triggerMutation = useMutation({
    mutationFn: () =>
      triggerAgent(projectId, selectedAgentType as string, {
        ...(websiteId ? { websiteId } : {}),
        ...(providerHint ? { provider: providerHint } : {}),
        ...(modelHint ? { model: modelHint } : {}),
      }),
    onSuccess: async (res) => {
      setError(null);
      setBanner(`Execution queued (${res.executionId}) — the worker agent processor is running it. Watch the trace below.`);
      setSelectedExecutionId(res.executionId);
      await invalidate();
    },
    onError: (err) => {
      setBanner(null);
      setError(err instanceof Error ? err.message : "Failed to trigger agent");
    },
  });

  const pingMutation = useMutation({
    mutationFn: (providerId: string) => pingLlmProvider(providerId),
    onSuccess: (res) => {
      setError(null);
      setBanner(`Ping OK — ${res.provider} (${res.model}, via ${res.source}): "${res.responseText}"`);
    },
    onError: (err) => {
      setBanner(null);
      setError(err instanceof Error ? err.message : "Ping failed (provider unconfigured or unreachable)");
    },
  });

  const connectMutation = useMutation({
    mutationFn: () =>
      connectLlmProvider(connectProviderId, {
        apiKey: connectApiKey,
        ...(connectModel ? { model: connectModel } : {}),
        ...(connectBaseUrl ? { baseUrl: connectBaseUrl } : {}),
      }),
    onSuccess: async () => {
      setConnectApiKey("");
      setBanner("Provider credential stored encrypted (AES-256-GCM). Use Ping to verify live access.");
      setError(null);
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to connect provider"),
  });

  const disconnectMutation = useMutation({
    mutationFn: (providerId: string) => disconnectLlmProvider(providerId),
    onSuccess: async () => {
      setBanner("Provider credential removed.");
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to disconnect provider"),
  });

  const providers = providersQuery.data?.providers ?? [];

  return (
    <div className="mx-auto max-w-6xl p-6 space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">
          <Link href={`/projects/${projectId}`} className="hover:underline">← Project</Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold">AI &amp; Automation — Agents</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Seven specialized SEO agents. Each run grounds itself in real MCP tool evidence first, then reasons with a
          routed LLM and can only call its registered read/write tools. Every step and tool call is persisted, and
          every output becomes a verifiable Recommendation. If no LLM provider is configured, executions fail
          explicitly — nothing is fabricated.
        </p>
      </header>

      {banner ? <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</div> : null}
      {error ? <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div> : null}

      <section className="rounded-lg border p-4 space-y-3">
        <h2 className="text-lg font-semibold">Model routing (LLM providers)</h2>
        <p className="text-sm text-muted-foreground">
          Dynamic routing across OpenRouter, Claude and OpenAI-compatible endpoints. Organization credentials are
          AES-256-GCM encrypted; environment keys are used as fallback. Keys are never shown back.
        </p>
        {providersQuery.data?.demo ? (
          <p className="rounded-md bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
            {providersQuery.data.message ?? "No LLM provider configured — agents will fail explicitly."}
          </p>
        ) : null}
        <ul className="space-y-2">
          {providers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <span className="font-medium">{p.displayName}</span>
              <Badge variant={p.configured ? "default" : "secondary"}>{p.source}</Badge>
              <span className="text-sm text-muted-foreground">default model: <code>{p.defaultModel}</code></span>
              <span className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" disabled={pingMutation.isPending} onClick={() => pingMutation.mutate(p.id)}>
                  Ping (live call)
                </Button>
                {p.source === "organization-credential" ? (
                  <Button size="sm" variant="outline" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate(p.id)}>
                    Disconnect
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 md:grid-cols-5">
          <select className={inputClasses} value={connectProviderId} onChange={(e) => setConnectProviderId(e.target.value)}>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.displayName}</option>
            ))}
          </select>
          <Input type="password" placeholder="API key" value={connectApiKey} onChange={(e) => setConnectApiKey(e.target.value)} />
          <Input placeholder="Model (optional)" value={connectModel} onChange={(e) => setConnectModel(e.target.value)} />
          <Input placeholder="Base URL (optional)" value={connectBaseUrl} onChange={(e) => setConnectBaseUrl(e.target.value)} />
          <Button disabled={!connectApiKey || connectMutation.isPending} onClick={() => connectMutation.mutate()}>
            Connect (encrypted)
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          OpenRouter suggestions: <code>nvidia/nemotron-3-ultra-550b-a55b:free</code>, <code>nvidia/nemotron-3.5-super-vl:free</code>,{" "}
          <code>nvidia/nemotron-3.5-lightning:free</code> — or any model id for the selected provider.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Agent catalog</h2>
        {agentsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading agents…</p> : null}
        <div className="grid gap-3 md:grid-cols-2">
          {(agentsQuery.data?.agents ?? []).map((agent) => (
            <article key={agent.id} className="rounded-lg border p-4 space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="font-medium">{agent.name}</h3>
                <Badge variant="outline">{agent.type}</Badge>
                {agent.isSystem ? <Badge variant="secondary">system</Badge> : null}
              </div>
              <p className="text-sm text-muted-foreground">{agent.description}</p>
              <p className="text-xs text-muted-foreground">
                Tools: {agent.allowedTools.join(", ") || "—"}
              </p>
              <p className="text-xs text-muted-foreground">
                Grounded first with: {agent.groundingTools.join(", ") || "—"}
              </p>
              <Button
                size="sm"
                variant={selectedAgentType === agent.type ? "default" : "outline"}
                onClick={() => setSelectedAgentType(agent.type)}
              >
                {selectedAgentType === agent.type ? "Selected for run ↓" : "Select to run"}
              </Button>
            </article>
          ))}
        </div>

        {selectedAgentType ? (
          <div className="rounded-lg border p-4 space-y-3">
            <h3 className="font-medium">Manual trigger — {selectedAgentType}</h3>
            <div className="grid gap-2 md:grid-cols-4">
              <select className={inputClasses} value={websiteId} onChange={(e) => setWebsiteId(e.target.value)}>
                <option value="">Website (optional)</option>
                {(websitesQuery.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>{w.name} — {w.url}</option>
                ))}
              </select>
              <select className={inputClasses} value={providerHint} onChange={(e) => setProviderHint(e.target.value)}>
                <option value="">Provider: auto</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.displayName}</option>
                ))}
              </select>
              <Input placeholder="Model override (optional)" value={modelHint} onChange={(e) => setModelHint(e.target.value)} />
              <Button disabled={triggerMutation.isPending} onClick={() => triggerMutation.mutate()}>
                {triggerMutation.isPending ? "Queuing…" : "Run agent"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              The run executes in the worker: grounding tools → LLM loop (max 6 turns, one tool per turn) → persisted
              Recommendations. CMS-proposing agents only create PENDING_APPROVAL changes — a human must approve before
              anything changes on your store.
            </p>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Executions &amp; tool-call trace</h2>
        <ul className="space-y-2">
          {(executionsQuery.data?.items ?? []).map((exec) => (
            <li key={exec.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{exec.agent?.name ?? exec.agentId}</span>
                <Badge variant={exec.status === "COMPLETED" ? "default" : exec.status === "FAILED" ? "destructive" : "secondary"}>
                  {exec.status}
                </Badge>
                {exec.output?.recommendationsCreated !== undefined ? (
                  <span className="text-xs text-muted-foreground">{exec.output.recommendationsCreated} recommendation(s)</span>
                ) : null}
                {exec.costUsd !== null ? <span className="text-xs text-muted-foreground">${Number(exec.costUsd).toFixed(4)}</span> : null}
                <span className="ml-auto text-xs text-muted-foreground">{new Date(exec.createdAt).toLocaleString()}</span>
                <Button size="sm" variant="outline" onClick={() => setSelectedExecutionId(exec.id)}>
                  Trace
                </Button>
              </div>
              {exec.error ? <p className="mt-1 text-sm text-red-700">{exec.error}</p> : null}
            </li>
          ))}
          {executionsQuery.data && executionsQuery.data.items.length === 0 ? (
            <li className="text-sm text-muted-foreground">No executions yet — select an agent above and run it.</li>
          ) : null}
        </ul>

        {selectedExecutionId ? (
          <div className="rounded-lg border p-4 space-y-2">
            <h3 className="font-medium">Trace — {selectedExecutionId}</h3>
            {executionDetailQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading trace…</p> : null}
            {executionDetailQuery.data?.output?.summary ? (
              <p className="text-sm">{executionDetailQuery.data.output.summary}</p>
            ) : null}
            <ol className="space-y-2">
              {(executionDetailQuery.data?.output?.steps ?? []).map((step, idx) => (
                <li key={idx} className="rounded-md bg-muted/40 p-2 text-xs">
                  <span className="font-medium">
                    #{idx + 1} {String(step.kind ?? "step")}
                    {typeof step.tool === "string" ? ` · ${step.tool}` : typeof step.toolCall === "string" ? ` · ${step.toolCall}` : ""}
                  </span>{" "}
                  <span className="text-muted-foreground">
                    {step.ok === false ? "failed" : "ok"}
                    {typeof step.error === "string" ? ` — ${step.error}` : ""}
                    {typeof step.toolCallRejected === "string" ? ` — ${step.toolCallRejected}` : ""}
                  </span>
                  <pre className="mt-1 overflow-auto whitespace-pre-wrap">{JSON.stringify(step, null, 2)}</pre>
                </li>
              ))}
            </ol>
            {executionDetailQuery.data?.error ? (
              <p className="text-sm text-red-700">Error: {executionDetailQuery.data.error}</p>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
