"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  approveWorkflowApproval,
  createWorkflow,
  executeWorkflow,
  fetchWorkflowApprovals,
  fetchWorkflowExecution,
  fetchWorkflowExecutions,
  fetchWorkflows,
  fetchWebsites,
  patchWorkflow,
  rejectWorkflowApproval,
  rollbackWorkflowExecution,
  type WorkflowRecord,
} from "@/lib/api";

const EXAMPLE_DEFINITION = JSON.stringify(
  {
    startNodeId: "audit",
    nodes: [
      { id: "audit", kind: "AGENT", label: "Technical audit", agentType: "TECHNICAL_SEO", next: "gate" },
      {
        id: "gate",
        kind: "CONDITION",
        label: "Data synced?",
        condition: { field: "steps.audit.output.status", op: "eq", value: "COMPLETED", onTrue: "strategy", onFalse: "end" },
      },
      { id: "strategy", kind: "AGENT", label: "Strategy", agentType: "SEO_STRATEGY" },
      { id: "end", kind: "DELAY", label: "End — skipped", config: { seconds: 0 } },
    ],
  },
  null,
  2,
);

/**
 * Workflows & HITL view (Module 6): core DAG templates (Automatic SEO Audit,
 * Keyword Opportunity Discovery, Product Optimization, SEO Monitoring, GEO
 * Monitoring), custom workflow builder (JSON definition), execution history
 * with step traces, and the mandatory human-approval queue showing
 * before/after diffs before any CMS mutation is applied.
 */
export default function WorkflowsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [websiteId, setWebsiteId] = useState("");
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [builderName, setBuilderName] = useState("");
  const [builderJson, setBuilderJson] = useState(EXAMPLE_DEFINITION);

  const workflowsQuery = useQuery({ queryKey: ["workflows", projectId], queryFn: () => fetchWorkflows(projectId) });
  const websitesQuery = useQuery({ queryKey: ["websites", projectId], queryFn: () => fetchWebsites(projectId) });
  const executionsQuery = useQuery({
    queryKey: ["workflow-executions", projectId],
    queryFn: () => fetchWorkflowExecutions(projectId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((e) => ["PENDING", "RUNNING", "WAITING_APPROVAL"].includes(e.status)) ? 3_000 : false;
    },
  });
  const executionDetailQuery = useQuery({
    queryKey: ["workflow-execution", selectedExecutionId],
    queryFn: () => fetchWorkflowExecution(selectedExecutionId as string),
    enabled: Boolean(selectedExecutionId),
  });
  const approvalsQuery = useQuery({
    queryKey: ["workflow-approvals"],
    queryFn: () => fetchWorkflowApprovals("PENDING"),
    retry: false,
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["workflows", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["workflow-executions", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["workflow-approvals"] });
  };

  const executeMutation = useMutation({
    mutationFn: (workflowId: string) =>
      executeWorkflow(workflowId, { projectId, ...(websiteId ? { websiteId } : {}) }),
    onSuccess: async (res) => {
      setError(null);
      setBanner(`Workflow queued (${res.executionId}). It will pause at any human-approval gate.`);
      setSelectedExecutionId(res.executionId);
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to execute workflow"),
  });

  const activateMutation = useMutation({
    mutationFn: (workflowId: string) => patchWorkflow(workflowId, { status: "ACTIVE" }),
    onSuccess: async () => {
      setBanner("Workflow activated.");
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to activate workflow"),
  });

  const rollbackMutation = useMutation({
    mutationFn: (executionId: string) => rollbackWorkflowExecution(executionId),
    onSuccess: async () => {
      setBanner("Rollback queued: reverse approval proposals will be created for every CMS change applied by this execution.");
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Rollback failed to queue"),
  });

  const decideMutation = useMutation({
    mutationFn: ({ approvalId, decision }: { approvalId: string; decision: "approve" | "reject" }) =>
      decision === "approve" ? approveWorkflowApproval(approvalId) : rejectWorkflowApproval(approvalId),
    onSuccess: async (_res, vars) => {
      setBanner(
        vars.decision === "approve"
          ? "Approved — the worker will now apply the gated CMS change (audit-logged) and resume the workflow."
          : "Rejected — the workflow execution will be marked FAILED with the rejection reason.",
      );
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Decision failed"),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      let definition: unknown;
      try {
        definition = JSON.parse(builderJson) as unknown;
      } catch {
        throw new Error("Builder JSON is not valid JSON — fix the syntax, then create again.");
      }
      return createWorkflow({ name: builderName.trim(), projectId, definition });
    },
    onSuccess: async () => {
      setBuilderName("");
      setBanner("Custom workflow created as DRAFT — activate it, then execute.");
      setError(null);
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to create workflow"),
  });

  const renderWorkflowRow = (workflow: WorkflowRecord) => (
    <li key={workflow.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
      <span className="font-medium">{workflow.name}</span>
      <Badge variant="outline">{workflow.status}</Badge>
      {workflow.isTemplate ? <Badge variant="secondary">core template</Badge> : null}
      <span className="text-xs text-muted-foreground">{workflow.definition.nodes.length} node(s)</span>
      <span className="ml-auto flex gap-2">
        {workflow.status !== "ACTIVE" ? (
          <Button size="sm" variant="outline" disabled={activateMutation.isPending} onClick={() => activateMutation.mutate(workflow.id)}>
            Activate
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={executeMutation.isPending || workflow.status === "PAUSED" || workflow.status === "ARCHIVED"}
          onClick={() => executeMutation.mutate(workflow.id)}
        >
          Execute
        </Button>
      </span>
      {workflow.description ? <span className="w-full text-sm text-muted-foreground">{workflow.description}</span> : null}
    </li>
  );

  return (
    <div className="mx-auto max-w-6xl p-6 space-y-8">
      <header>
        <p className="text-sm text-muted-foreground">
          <Link href={`/projects/${projectId}`} className="hover:underline">← Project</Link>
        </p>
        <h1 className="mt-2 text-2xl font-semibold">AI &amp; Automation — Workflows &amp; Human-in-the-Loop</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          DAG workflows chain MCP tools and agents with conditional branches and retries. Steps needing external CMS
          mutations always pause for mandatory human approval with a before/after diff — nothing is applied until a
          person approves, and every applied change can be rolled back through a reverse approval proposal.
        </p>
        <div className="mt-3 flex max-w-md items-center gap-2">
          <select className={inputClasses} value={websiteId} onChange={(e) => setWebsiteId(e.target.value)}>
            <option value="">Website for executions (optional)</option>
            {(websitesQuery.data ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.name} — {w.url}</option>
            ))}
          </select>
        </div>
      </header>

      {banner ? <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</div> : null}
      {error ? <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div> : null}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Core workflows</h2>
        <ul className="space-y-2">
          {(workflowsQuery.data?.templates ?? []).map(renderWorkflowRow)}
          {(workflowsQuery.data?.templates ?? []).length === 0 && !workflowsQuery.isLoading ? (
            <li className="text-sm text-muted-foreground">Loading core templates…</li>
          ) : null}
        </ul>
        <h2 className="text-lg font-semibold">Your workflows</h2>
        <ul className="space-y-2">
          {(workflowsQuery.data?.workflows ?? []).map(renderWorkflowRow)}
          {(workflowsQuery.data?.workflows ?? []).length === 0 ? (
            <li className="text-sm text-muted-foreground">No custom workflows yet — build one below.</li>
          ) : null}
        </ul>
      </section>

      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Workflow builder (JSON definition)</h2>
        <p className="text-sm text-muted-foreground">
          Node kinds: <code>AGENT</code> (agentType), <code>MCP_TOOL</code> (toolName), <code>CONDITION</code> (field/op/value
          with onTrue/onFalse branches), <code>APPROVAL</code> (pauses for a human), <code>DELAY</code>. The server
          validates the graph (ids, targets, required fields) before saving.
        </p>
        <Input placeholder="Workflow name" value={builderName} onChange={(e) => setBuilderName(e.target.value)} />
        <textarea className="h-64 w-full rounded-md border p-2 font-mono text-xs" value={builderJson} onChange={(e) => setBuilderJson(e.target.value)} />
        <Button disabled={!builderName.trim() || createMutation.isPending} onClick={() => createMutation.mutate()}>
          Create workflow (DRAFT)
        </Button>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Human approval queue</h2>
        {approvalsQuery.error ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            The approval queue requires the workflow:approve permission — ask an OWNER/ADMIN to approve gated changes.
          </p>
        ) : null}
        {(approvalsQuery.data ?? []).map((approval) => (
          <article key={approval.id} className="rounded-lg border p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{approval.title}</span>
              <Badge variant="secondary">PENDING</Badge>
              {approval.workflow?.name ? <span className="text-xs text-muted-foreground">{approval.workflow.name}</span> : null}
            </div>
            {approval.description ? <p className="text-sm text-muted-foreground">{approval.description}</p> : null}
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <p className="text-sm font-medium">Before</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-red-50 p-3 text-xs">{JSON.stringify(approval.beforeState, null, 2)}</pre>
              </div>
              <div>
                <p className="text-sm font-medium">After applying</p>
                <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-emerald-50 p-3 text-xs">{JSON.stringify(approval.afterState, null, 2)}</pre>
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ approvalId: approval.id, decision: "approve" })}>
                Approve &amp; apply
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={decideMutation.isPending}
                onClick={() => decideMutation.mutate({ approvalId: approval.id, decision: "reject" })}
              >
                Reject
              </Button>
            </div>
          </article>
        ))}
        {approvalsQuery.data && approvalsQuery.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No pending approvals. Approval gates appear here when a workflow (e.g. Product Optimization) pauses.</p>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Execution history</h2>
        <ul className="space-y-2">
          {(executionsQuery.data?.items ?? []).map((exec) => (
            <li key={exec.id} className="rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{exec.workflow?.name ?? exec.workflowId}</span>
                <Badge
                  variant={
                    exec.status === "COMPLETED" ? "default"
                    : exec.status === "FAILED" ? "destructive"
                    : exec.status === "WAITING_APPROVAL" ? "secondary"
                    : "outline"
                  }
                >
                  {exec.status}
                </Badge>
                <span className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSelectedExecutionId(exec.id)}>Steps</Button>
                  <Button size="sm" variant="outline" disabled={rollbackMutation.isPending} onClick={() => rollbackMutation.mutate(exec.id)}>
                    Rollback
                  </Button>
                </span>
              </div>
              {exec.error ? <p className="mt-1 text-sm text-red-700">{exec.error}</p> : null}
            </li>
          ))}
          {executionsQuery.data && executionsQuery.data.items.length === 0 ? (
            <li className="text-sm text-muted-foreground">No executions yet — run a core workflow above.</li>
          ) : null}
        </ul>

        {selectedExecutionId ? (
          <div className="rounded-lg border p-4 space-y-2">
            <h3 className="font-medium">Steps — {selectedExecutionId}</h3>
            {executionDetailQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading steps…</p> : null}
            <ol className="space-y-2">
              {(executionDetailQuery.data?.steps ?? []).map((step, idx) => (
                <li key={step.id} className="rounded-md bg-muted/40 p-2 text-xs">
                  <span className="font-medium">
                    #{idx + 1} {step.name} ({step.nodeType}) — {step.status}
                    {step.retryCount > 0 ? ` · retries ${step.retryCount}` : ""}
                  </span>
                  {step.output ? <pre className="mt-1 overflow-auto whitespace-pre-wrap">{JSON.stringify(step.output, null, 2)}</pre> : null}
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
