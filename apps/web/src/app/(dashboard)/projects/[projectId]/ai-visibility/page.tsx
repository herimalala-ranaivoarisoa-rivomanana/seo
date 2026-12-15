"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  connectAiProvider,
  createAiPrompt,
  disconnectAiProvider,
  fetchAiPrompts,
  fetchAiProviders,
  fetchAiVisibilityDashboard,
  fetchAiVisibilityTrends,
  removeAiPrompt,
  runAiVisibilityChecks,
} from "@/lib/api";

const PROVIDER_LABELS: Record<string, string> = {
  PERPLEXITY: "Perplexity",
  GEMINI: "Google Gemini",
  OPENROUTER: "OpenRouter (web-grounded)",
  OPENAI_CHAT: "ChatGPT Search (OpenAI)",
};

function engineLabel(engine: string): string {
  return engine === "CHATGPT_SEARCH" ? "ChatGPT Search" : engine;
}

/**
 * AI Visibility (GEO) dashboard (Module 4): provider connection with
 * encrypted credentials, monitored prompt sets, on-demand grounded checks
 * via BullMQ, brand mention rates, cited sources, competitor share of
 * voice and historical visibility trends. Unconfigured providers show an
 * explicit demo state — no fabricated visibility data.
 */
export default function AiVisibilityPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [connectProviderId, setConnectProviderId] = useState("PERPLEXITY");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [newPrompt, setNewPrompt] = useState("");

  const providersQuery = useQuery({ queryKey: ["ai-providers", projectId], queryFn: () => fetchAiProviders(projectId) });
  const dashboardQuery = useQuery({ queryKey: ["ai-dashboard", projectId], queryFn: () => fetchAiVisibilityDashboard(projectId) });
  const promptsQuery = useQuery({ queryKey: ["ai-prompts", projectId], queryFn: () => fetchAiPrompts(projectId) });
  const trendsQuery = useQuery({ queryKey: ["ai-trends", projectId], queryFn: () => fetchAiVisibilityTrends(projectId) });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["ai-providers", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["ai-dashboard", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["ai-prompts", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["ai-trends", projectId] });
  };

  const connectMutation = useMutation({
    mutationFn: () => connectAiProvider(projectId, connectProviderId, apiKey.trim(), model.trim() || undefined),
    onSuccess: async () => {
      setApiKey("");
      setBanner(`${PROVIDER_LABELS[connectProviderId] ?? connectProviderId} credential stored (encrypted). Run checks to verify live access.`);
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Provider connection failed"),
  });

  const disconnectMutation = useMutation({
    mutationFn: (providerId: string) => disconnectAiProvider(projectId, providerId),
    onSuccess: async () => {
      setBanner("Provider disconnected and its credential deleted.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Disconnect failed"),
  });

  const createPromptMutation = useMutation({
    mutationFn: () => createAiPrompt(projectId, newPrompt.trim()),
    onSuccess: async () => {
      setNewPrompt("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Prompt creation failed"),
  });

  const deletePromptMutation = useMutation({
    mutationFn: (id: string) => removeAiPrompt(id),
    onSuccess: invalidate,
  });

  const runMutation = useMutation({
    mutationFn: () => runAiVisibilityChecks(projectId),
    onSuccess: async (result) => {
      setBanner(
        result.status === "unconfigured"
          ? (result.message ?? "No provider configured — demo state, no checks were fabricated.")
          : `Queued ${result.queued} grounded check(s) — results appear once the worker finishes.`,
      );
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Check run failed"),
  });

  const trendData = useMemo(() => {
    const rows = trendsQuery.data?.series ?? [];
    const byDate = new Map<string, Record<string, number | string>>();
    for (const row of rows) {
      const date = String(row.date).slice(0, 10);
      const entry = byDate.get(date) ?? { date };
      entry[row.engine] = row.visibilityScore;
      byDate.set(date, entry);
    }
    return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }, [trendsQuery.data]);

  const trendEngines = useMemo(
    () => [...new Set((trendsQuery.data?.series ?? []).map((r) => r.engine))],
    [trendsQuery.data],
  );

  const siblingSov = (dashboardQuery.data?.competitorShareOfVoice ?? []).map((entry) => ({
    competitor: entry.competitor,
    share: entry.share,
    mentions: entry.mentions,
  }));

  const demo = dashboardQuery.data?.demo ?? providersQuery.data?.demo ?? true;

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">AI Visibility (GEO)</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Track brand mentions and citations across web-grounded AI search (Perplexity, Gemini, OpenRouter online
          models, ChatGPT Search). Only authorized APIs are used — never scraping, never fabricated data.
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {demo ? (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Demo state: no AI search provider is configured. Connect a provider API key below to run real grounded
          checks — until then every metric here stays explicitly empty rather than simulated.
        </p>
      ) : null}

      {/* Providers */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Providers</h2>
        {providersQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading providers…</p>
        ) : (
          <ul className="divide-y text-sm">
            {(providersQuery.data?.providers ?? []).map((provider) => (
              <li key={provider.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{provider.displayName}</span>
                <Badge variant="outline">Grounded · {provider.defaultModel}</Badge>
                {provider.configured ? (
                  <Badge variant="success">Configured</Badge>
                ) : (
                  <Badge variant="warning">Not configured</Badge>
                )}
                <span className="text-xs text-muted-foreground">{provider.description}</span>
                {provider.configured ? (
                  <Button variant="ghost" size="sm" className="ml-auto" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate(provider.id)}>
                    Disconnect
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        <form
          className="mt-4 grid gap-2 border-t pt-3 sm:grid-cols-[1fr_2fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            connectMutation.mutate();
          }}
        >
          <select
            aria-label="Provider"
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            value={connectProviderId}
            onChange={(e) => setConnectProviderId(e.target.value)}
          >
            {Object.entries(PROVIDER_LABELS).map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
          <Input type="password" aria-label="API key" placeholder="API key (stored encrypted)" autoComplete="new-password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          <Input aria-label="Model override (optional)" placeholder="Model override (optional)" value={model} onChange={(e) => setModel(e.target.value)} />
          <Button type="submit" disabled={connectMutation.isPending || !apiKey.trim()}>
            {connectMutation.isPending ? "Connecting…" : "Connect"}
          </Button>
        </form>
      </div>

      {/* Prompts + run */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Monitored prompts</h2>
          <Button onClick={() => runMutation.mutate()} disabled={runMutation.isPending}>
            {runMutation.isPending ? "Queuing…" : "Run visibility checks"}
          </Button>
        </div>
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            createPromptMutation.mutate();
          }}
        >
          <Input placeholder="e.g. best seo tool for agencies" value={newPrompt} onChange={(e) => setNewPrompt(e.target.value)} />
          <Button type="submit" variant="outline" disabled={!newPrompt.trim() || createPromptMutation.isPending}>
            Add prompt
          </Button>
        </form>
        {promptsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading prompts…</p>
        ) : (promptsQuery.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No monitored prompts yet — add the questions you want tracked across AI search.</p>
        ) : (
          <ul className="divide-y text-sm">
            {(promptsQuery.data?.items ?? []).map((prompt) => (
              <li key={prompt.id} className="flex items-center gap-2 py-1.5">
                <span>{prompt.prompt}</span>
                {prompt.engine ? <Badge variant="outline">{engineLabel(prompt.engine)}</Badge> : null}
                <Button variant="ghost" size="sm" className="ml-auto" disabled={deletePromptMutation.isPending} onClick={() => deletePromptMutation.mutate(prompt.id)}>
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Dashboard metrics */}
      {dashboardQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading visibility dashboard…</p>
      ) : dashboardQuery.data ? (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Brand mention rate</p>
              <p className="mt-1 text-2xl font-semibold">
                {dashboardQuery.data.brandMentionRate !== null ? `${dashboardQuery.data.brandMentionRate}%` : "—"}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Checks run</p>
              <p className="mt-1 text-2xl font-semibold">{dashboardQuery.data.totalChecks}</p>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Cited URLs (tracked)</p>
              <p className="mt-1 text-2xl font-semibold">{dashboardQuery.data.topCitedUrls.length}</p>
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Competitors mentioned</p>
              <p className="mt-1 text-2xl font-semibold">{dashboardQuery.data.competitorShareOfVoice.length}</p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <h2 className="mb-2 font-medium">Visibility trend (daily score)</h2>
              {trendData.length === 0 ? (
                <p className="text-sm text-muted-foreground">No completed checks yet — run checks above to start the trend.</p>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trendData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      {trendEngines.map((engine, index) => (
                        <Line
                          key={engine}
                          type="monotone"
                          dataKey={engine}
                          name={engineLabel(engine)}
                          stroke={["#2563eb", "#059669", "#d97706", "#7c3aed"][index % 4] ?? "#2563eb"}
                          strokeWidth={2}
                          dot={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <h2 className="mb-2 font-medium">Competitor share of voice</h2>
              {siblingSov.length === 0 ? (
                <p className="text-sm text-muted-foreground">No competitor mentions captured yet.</p>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={siblingSov} layout="vertical" margin={{ left: 8, right: 16 }}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                      <YAxis type="category" dataKey="competitor" width={130} tick={{ fontSize: 12 }} />
                      <Tooltip formatter={(value: unknown) => [`${String(value ?? 0)}%`, "Share"]} />
                      <Bar dataKey="share" fill="#7c3aed" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <h2 className="mb-2 font-medium">Mention rate by provider</h2>
              {dashboardQuery.data.byEngine.length === 0 ? (
                <p className="text-sm text-muted-foreground">No provider breakdown yet.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {dashboardQuery.data.byEngine.map((row) => (
                    <li key={row.engine} className="flex items-center gap-2">
                      <span className="font-medium">{engineLabel(row.engine)}</span>
                      <Badge variant="secondary">{row.mentionRate}% mentioned</Badge>
                      <span className="text-xs text-muted-foreground">
                        {row.mentions}/{row.checks} checks · {row.citations} citations
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <h2 className="mb-2 font-medium">Most cited source URLs</h2>
              {dashboardQuery.data.topCitedUrls.length === 0 ? (
                <p className="text-sm text-muted-foreground">No citations captured yet.</p>
              ) : (
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {dashboardQuery.data.topCitedUrls.map((entry) => (
                    <li key={entry.url} className="break-all">
                      <span className="font-mono text-xs">{entry.url}</span>{" "}
                      <Badge variant="outline">{entry.count}×</Badge>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>

          <div className="rounded-lg border bg-card p-4 shadow-sm">
            <h2 className="mb-2 font-medium">Recent checks</h2>
            {dashboardQuery.data.recentChecks.length === 0 ? (
              <p className="text-sm text-muted-foreground">No checks recorded yet.</p>
            ) : (
              <ul className="divide-y text-sm">
                {dashboardQuery.data.recentChecks.map((check) => (
                  <li key={check.id} className="py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">{engineLabel(check.engine)}</Badge>
                      {check.brandMentioned ? <Badge variant="success">Brand mentioned</Badge> : <Badge variant="secondary">Not mentioned</Badge>}
                      {check.sentiment ? <Badge variant="outline">{check.sentiment}</Badge> : null}
                      <span className="ml-auto text-xs text-muted-foreground">{new Date(check.checkedAt).toLocaleString()}</span>
                    </div>
                    <p className="mt-1 font-medium">“{check.query}”</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
