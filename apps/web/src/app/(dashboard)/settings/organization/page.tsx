"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchOrganizationById, getOrganizationId, updateOrganization } from "@/lib/api";

/**
 * Settings → Organization (Module 7): workspace identity (name, logo URL)
 * and current plan, persisted via PATCH /organizations/:id.
 */
export default function OrganizationSettingsPage() {
  const queryClient = useQueryClient();
  const organizationId = getOrganizationId() ?? "";
  const [name, setName] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const orgQuery = useQuery({
    queryKey: ["organization", organizationId],
    queryFn: () => fetchOrganizationById(organizationId),
    enabled: Boolean(organizationId),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      updateOrganization(organizationId, {
        ...(name !== null ? { name } : {}),
        ...(logo !== null ? { logo: logo.trim() === "" ? null : logo } : {}),
      }),
    onSuccess: async () => {
      setError(null);
      setBanner("Organization settings saved.");
      await queryClient.invalidateQueries({ queryKey: ["organization", organizationId] });
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to save organization (requires organization:update)"),
  });

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — Organization</h1>
        <p className="mt-1 text-sm text-muted-foreground">Workspace identity for the currently selected organization.</p>
      </header>

      {banner ? <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</p> : null}
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      {orgQuery.isLoading ? <div className="h-48 animate-pulse rounded-lg bg-muted" aria-busy="true" /> : null}

      {orgQuery.data ? (
        <section className="space-y-3 rounded-lg border p-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Plan</span>
            <Badge variant="default">{orgQuery.data.plan}</Badge>
            <a href="/settings/billing" className="ml-auto text-sm underline">Manage billing →</a>
          </div>
          <label className="block text-sm font-medium">
            Organization name
            <Input className="mt-1" value={name ?? orgQuery.data.name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block text-sm font-medium">
            Logo URL (optional)
            <Input className="mt-1" value={logo ?? orgQuery.data.logo ?? ""} onChange={(e) => setLogo(e.target.value)} placeholder="https://…" />
          </label>
          <p className="text-xs text-muted-foreground">Slug: <code>{orgQuery.data.slug}</code> (immutable)</p>
          <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
            {saveMutation.isPending ? "Saving…" : "Save organization"}
          </Button>
        </section>
      ) : null}
    </div>
  );
}
