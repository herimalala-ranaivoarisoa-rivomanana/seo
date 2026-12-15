"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchMe, updateMyProfile } from "@/lib/api";

/**
 * Settings → Profile (Module 7): the signed-in user's display name,
 * email verification state and organization memberships.
 */
export default function ProfileSettingsPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const meQuery = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const displayName = name ?? meQuery.data?.name ?? "";

  const saveMutation = useMutation({
    mutationFn: () => updateMyProfile(displayName.trim()),
    onSuccess: async () => {
      setError(null);
      setBanner("Profile updated.");
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to update profile"),
  });

  return (
    <div className="max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — Profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your identity across all organizations you belong to.</p>
      </header>

      {banner ? <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</p> : null}
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      {meQuery.isLoading ? <div className="h-40 animate-pulse rounded-lg bg-muted" aria-busy="true" /> : null}

      {meQuery.data ? (
        <>
          <section className="space-y-3 rounded-lg border p-4">
            <label className="block text-sm font-medium">
              Display name
              <Input
                className="mt-1"
                value={displayName}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
              />
            </label>
            <Button disabled={!displayName.trim() || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? "Saving…" : "Save profile"}
            </Button>
            <dl className="grid grid-cols-2 gap-3 pt-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Email</dt>
                <dd className="font-medium">{meQuery.data.email}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Email verified</dt>
                <dd><Badge variant={meQuery.data.emailVerified ? "default" : "secondary"}>{meQuery.data.emailVerified ? "verified" : "not verified"}</Badge></dd>
              </div>
            </dl>
          </section>

          <section className="rounded-lg border p-4">
            <h2 className="font-medium">Your organizations</h2>
            <ul className="mt-2 divide-y text-sm">
              {meQuery.data.organizations.map((org) => (
                <li key={org.id} className="flex items-center gap-2 py-2">
                  <span className="font-medium">{org.name}</span>
                  <Badge variant="outline">{org.role}</Badge>
                  <Badge variant="secondary">{org.plan}</Badge>
                  <span className="ml-auto text-xs text-muted-foreground">{org.permissions.length} permission(s)</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}
