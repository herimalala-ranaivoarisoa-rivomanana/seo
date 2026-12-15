"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  acceptRecommendation,
  assignRecommendation,
  completeRecommendation,
  deferRecommendation,
  fetchOrganizationMembers,
  fetchRecommendations,
  getOrganizationId,
  rejectRecommendation,
  verifyRecommendation,
  type RecommendationRecord,
} from "@/lib/api";

const STATUSES = ["", "PENDING", "APPROVED", "IN_PROGRESS", "DEFERRED", "COMPLETED", "REJECTED"];
const PRIORITIES = ["", "CRITICAL", "HIGH", "MEDIUM", "LOW"];
const TYPES = ["", "FIX_ISSUE", "CREATE_CONTENT", "OPTIMIZE_PAGE", "TARGET_KEYWORD", "UPDATE_SCHEMA", "DISAVOW_LINK"];

/**
 * Recommendation Center (Module 7): organization-wide inbox consolidating
 * every Recommendation (agents, audits, rules) with filters and the full
 * workflow — accept, reject, defer, assign, complete, verify. Transitions
 * are enforced server-side (RBAC + state machine) and audit-logged.
 */
export default function RecommendationsPage() {
  const queryClient = useQueryClient();
  const organizationId = getOrganizationId() ?? "";
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [type, setType] = useState("");
  const [search, setSearch] = useState("");
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, string>>({});
  const [assignSelections, setAssignSelections] = useState<Record<string, string>>({});

  const listQuery = useQuery({
    queryKey: ["recommendations", status, priority, type, search],
    queryFn: () =>
      fetchRecommendations({
        ...(status ? { status } : {}),
        ...(priority ? { priority } : {}),
        ...(type ? { type } : {}),
        ...(search ? { search } : {}),
      }),
  });

  const membersQuery = useQuery({
    queryKey: ["org-members", organizationId],
    queryFn: () => fetchOrganizationMembers(organizationId),
    enabled: Boolean(organizationId),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["recommendations"] });
    await queryClient.invalidateQueries({ queryKey: ["executive-dashboard"] });
  };

  const onSuccess = async (message: string) => {
    setError(null);
    setBanner(message);
    await invalidate();
  };
  const onError = (err: unknown) => {
    setBanner(null);
    setError(err instanceof Error ? err.message : "Action failed — check your role permissions and the recommendation status.");
  };

  const acceptMutation = useMutation({ mutationFn: (id: string) => acceptRecommendation(id), onSuccess: () => void onSuccess("Recommendation approved."), onError });
  const rejectMutation = useMutation({ mutationFn: (id: string) => rejectRecommendation(id), onSuccess: () => void onSuccess("Recommendation rejected."), onError });
  const deferMutation = useMutation({ mutationFn: (id: string) => deferRecommendation(id, {}), onSuccess: () => void onSuccess("Recommendation deferred."), onError });
  const completeMutation = useMutation({ mutationFn: (id: string) => completeRecommendation(id), onSuccess: () => void onSuccess("Recommendation marked completed."), onError });
  const assignMutation = useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }) => assignRecommendation(id, userId),
    onSuccess: () => void onSuccess("Recommendation assigned."),
    onError,
  });
  const verifyMutation = useMutation({
    mutationFn: (id: string) => verifyRecommendation(id),
    onSuccess: (res) => {
      setVerifyResults((prev) => ({ ...prev, [res.recommendationId]: `${res.verified ? "✓ Verified" : "✗ Not verified"} — ${res.evidence}` }));
      void onSuccess("Verification recorded in the audit trail.");
    },
    onError,
  });

  const busy = acceptMutation.isPending || rejectMutation.isPending || deferMutation.isPending || completeMutation.isPending || assignMutation.isPending || verifyMutation.isPending;

  const renderActions = (rec: RecommendationRecord) => {
    const assigneeOptions = membersQuery.data ?? [];
    return (
      <div className="flex flex-wrap items-center gap-2">
        {(rec.status === "PENDING" || rec.status === "DEFERRED") ? (
          <Button size="sm" disabled={busy} onClick={() => acceptMutation.mutate(rec.id)}>Accept</Button>
        ) : null}
        {(rec.status === "PENDING" || rec.status === "DEFERRED" || rec.status === "APPROVED") ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => rejectMutation.mutate(rec.id)}>Reject</Button>
        ) : null}
        {(rec.status === "PENDING" || rec.status === "APPROVED") ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => deferMutation.mutate(rec.id)}>Defer</Button>
        ) : null}
        {rec.status !== "COMPLETED" && rec.status !== "REJECTED" ? (
          <span className="flex items-center gap-1">
            <select
              className={`${inputClasses} h-8 w-44 text-xs`}
              value={assignSelections[rec.id] ?? ""}
              onChange={(e) => setAssignSelections((prev) => ({ ...prev, [rec.id]: e.target.value }))}
              aria-label="Assign to member"
            >
              <option value="">Assign to…</option>
              {assigneeOptions.map((m) => (
                <option key={m.userId} value={m.userId}>{m.user.name ?? m.user.email} ({m.role.name})</option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !assignSelections[rec.id]}
              onClick={() => assignMutation.mutate({ id: rec.id, userId: assignSelections[rec.id] as string })}
            >
              Assign
            </Button>
          </span>
        ) : null}
        {rec.status !== "COMPLETED" && rec.status !== "REJECTED" ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => completeMutation.mutate(rec.id)}>Complete</Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => verifyMutation.mutate(rec.id)}>Verify result</Button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Recommendation Center</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Every recommendation from agents, audits and rules in one inbox — with estimated impact, effort and the
          approval workflow. Actions are permission-checked server-side and written to the audit log; invalid
          transitions are rejected with an explanation.
        </p>
      </header>

      {banner ? <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</p> : null}
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <select className={`${inputClasses} w-40`} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          {STATUSES.map((s) => <option key={s} value={s}>{s ? `Status: ${s}` : "All statuses"}</option>)}
        </select>
        <select className={`${inputClasses} w-40`} value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority filter">
          {PRIORITIES.map((p) => <option key={p} value={p}>{p ? `Priority: ${p}` : "All priorities"}</option>)}
        </select>
        <select className={`${inputClasses} w-48`} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type filter">
          {TYPES.map((t) => <option key={t} value={t}>{t ? `Type: ${t}` : "All types"}</option>)}
        </select>
        <Input className="w-64" placeholder="Search title/description…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {listQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading recommendations…</p> : null}
      {listQuery.error ? (
        <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Failed to load recommendations ({listQuery.error instanceof Error ? listQuery.error.message : "request failed"}).
        </p>
      ) : null}

      <div className="space-y-3">
        {(listQuery.data?.items ?? []).map((rec) => (
          <article key={rec.id} className="rounded-lg border p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{rec.title}</span>
              <Badge variant={rec.priority === "CRITICAL" || rec.priority === "HIGH" ? "destructive" : "secondary"}>{rec.priority}</Badge>
              <Badge variant="outline">{rec.status}</Badge>
              <Badge variant="outline">{rec.type.replace(/_/g, " ")}</Badge>
              <span className="ml-auto text-xs text-muted-foreground">
                impact {rec.impactScore} · effort {rec.effortScore}
                {rec.project ? ` · ${rec.project.name}` : ""}
                {rec.assignee ? ` · @${rec.assignee.name ?? rec.assignee.email}` : " · unassigned"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{rec.description}</p>
            {verifyResults[rec.id] ? (
              <p className="rounded-md bg-muted/50 p-2 text-sm">{verifyResults[rec.id]}</p>
            ) : null}
            {renderActions(rec)}
          </article>
        ))}
        {listQuery.data && listQuery.data.items.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            No recommendations match these filters. Recommendations appear here when audits, agents or rules find work to do.
          </p>
        ) : null}
      </div>
    </div>
  );
}
