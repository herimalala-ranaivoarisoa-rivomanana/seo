"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { fetchMe, fetchOrganizationRoles, getOrganizationId } from "@/lib/api";

/**
 * Settings → Permissions (Module 7): RBAC matrix viewer — every seeded
 * role with its permission set (sourced live from GET /organizations/:id/roles),
 * plus the current user's effective permissions in this organization.
 */
export default function PermissionsSettingsPage() {
  const organizationId = getOrganizationId() ?? "";
  const [filter, setFilter] = useState("");

  const rolesQuery = useQuery({
    queryKey: ["org-roles", organizationId],
    queryFn: () => fetchOrganizationRoles(organizationId),
    enabled: Boolean(organizationId),
  });
  const meQuery = useQuery({ queryKey: ["me"], queryFn: fetchMe });
  const myPermissions = meQuery.data?.organizations.find((o) => o.id === organizationId)?.permissions ?? [];

  const grouped = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (rolesQuery.data ?? []).map((role) => ({
      ...role,
      visiblePermissions: role.permissions
        .map((p) => p.name)
        .filter((name) => !q || name.toLowerCase().includes(q) || role.name.toLowerCase().includes(q))
        .sort(),
    }));
  }, [rolesQuery.data, filter]);

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — Permissions</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Role-based access control matrix for this organization. Every API endpoint declares its required permission;
          the server fails closed (403) when it is missing.
        </p>
      </header>

      <section className="rounded-lg border p-4">
        <h2 className="font-medium">Your effective permissions</h2>
        {myPermissions.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1">
            {myPermissions.map((permission) => (
              <Badge key={permission} variant="secondary">{permission}</Badge>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Select an organization or no permissions are resolved yet.</p>
        )}
      </section>

      <Input className="max-w-sm" placeholder="Filter permissions or roles…" value={filter} onChange={(e) => setFilter(e.target.value)} />

      {rolesQuery.isLoading ? <div className="h-48 animate-pulse rounded-lg bg-muted" aria-busy="true" /> : null}

      <div className="grid gap-3 md:grid-cols-2">
        {grouped.map((role) => (
          <section key={role.id} className="rounded-lg border p-4">
            <div className="flex items-center gap-2">
              <h3 className="font-medium">{role.name}</h3>
              <Badge variant="outline">{role.permissions.length} permission(s)</Badge>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {role.visiblePermissions.map((permission) => (
                <code key={permission} className="rounded bg-muted px-1.5 py-0.5 text-xs">{permission}</code>
              ))}
              {role.visiblePermissions.length === 0 ? (
                <span className="text-xs text-muted-foreground">No permissions match the filter.</span>
              ) : null}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
