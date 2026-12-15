"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  fetchOrganizationMembers,
  fetchOrganizationRoles,
  getOrganizationId,
  inviteOrganizationMember,
  removeOrganizationMember,
  updateOrganizationMemberRole,
} from "@/lib/api";

const FALLBACK_ROLES = ["OWNER", "ADMIN", "SEO_MANAGER", "ANALYST", "VIEWER"];

/**
 * Settings → Members (Module 7): invitation by email, role management
 * (OWNER/ADMIN/SEO_MANAGER/ANALYST/VIEWER) and removal — backed by the
 * organization membership endpoints, all RBAC-enforced server-side.
 */
export default function MembersSettingsPage() {
  const queryClient = useQueryClient();
  const organizationId = getOrganizationId() ?? "";
  const [email, setEmail] = useState("");
  const [roleName, setRoleName] = useState("ANALYST");
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ["org-members", organizationId],
    queryFn: () => fetchOrganizationMembers(organizationId),
    enabled: Boolean(organizationId),
  });
  const rolesQuery = useQuery({
    queryKey: ["org-roles", organizationId],
    queryFn: () => fetchOrganizationRoles(organizationId),
    enabled: Boolean(organizationId),
  });
  const roleOptions = rolesQuery.data?.map((r) => r.name) ?? FALLBACK_ROLES;

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["org-members", organizationId] });
  };
  const onSuccess = async (message: string) => {
    setError(null);
    setBanner(message);
    await invalidate();
  };
  const onError = (err: unknown) => {
    setBanner(null);
    setError(err instanceof Error ? err.message : "Action failed (requires member:invite / organization:update)");
  };

  const inviteMutation = useMutation({
    mutationFn: () => inviteOrganizationMember(organizationId, { email: email.trim(), roleName }),
    onSuccess: async () => {
      setEmail("");
      await onSuccess("Invitation sent (existing user added to the organization).");
    },
    onError,
  });
  const roleMutation = useMutation({
    mutationFn: ({ userId, nextRole }: { userId: string; nextRole: string }) =>
      updateOrganizationMemberRole(organizationId, userId, nextRole),
    onSuccess: () => void onSuccess("Member role updated."),
    onError,
  });
  const removeMutation = useMutation({
    mutationFn: (userId: string) => removeOrganizationMember(organizationId, userId),
    onSuccess: () => void onSuccess("Member removed."),
    onError,
  });

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — Members</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Invite existing users by email and manage their roles. Plan member limits are enforced by the billing quota
          (see Billing &amp; Quotas).
        </p>
      </header>

      {banner ? <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</p> : null}
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="font-medium">Invite a member</h2>
        <div className="flex flex-wrap gap-2">
          <Input className="w-72" placeholder="existing user email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className={`${inputClasses} w-44`} value={roleName} onChange={(e) => setRoleName(e.target.value)} aria-label="Role">
            {roleOptions.map((role) => (
              <option key={role} value={role}>{role}</option>
            ))}
          </select>
          <Button disabled={!email.trim() || inviteMutation.isPending} onClick={() => inviteMutation.mutate()}>
            {inviteMutation.isPending ? "Inviting…" : "Invite"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The invited email must belong to a registered user — unknown emails are rejected explicitly (no placeholder accounts).
        </p>
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="font-medium">Current members</h2>
        {membersQuery.isLoading ? <p className="mt-2 text-sm text-muted-foreground">Loading members…</p> : null}
        <ul className="mt-2 divide-y text-sm">
          {(membersQuery.data ?? []).map((member) => (
            <li key={member.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{member.user.name ?? member.user.email}</span>
              <span className="text-muted-foreground">{member.user.email}</span>
              <Badge variant="outline">{member.role.name}</Badge>
              <span className="ml-auto flex items-center gap-2">
                <select
                  className={`${inputClasses} h-8 w-40 text-xs`}
                  value={member.role.name}
                  disabled={roleMutation.isPending}
                  onChange={(e) => roleMutation.mutate({ userId: member.userId, nextRole: e.target.value })}
                  aria-label={`Role for ${member.user.email}`}
                >
                  {roleOptions.map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={removeMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Remove ${member.user.email} from this organization?`)) {
                      removeMutation.mutate(member.userId);
                    }
                  }}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
