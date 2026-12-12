"use client";

import { ChevronsUpDown } from "lucide-react";
import type { UserProfile } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface OrganizationSwitcherProps {
  organizations: UserProfile["organizations"];
  value: string | null;
  onChange: (organizationId: string) => void;
  className?: string;
}

/**
 * Organization switcher (Phase 1 dashboard layout).
 * The selection is persisted by the caller (localStorage) and sent to the
 * API as `X-Organization-ID` on every subsequent request.
 */
export function OrganizationSwitcher({ organizations, value, onChange, className }: OrganizationSwitcherProps) {
  if (organizations.length === 0) {
    return (
      <span className={cn("inline-flex items-center rounded-md border border-input px-3 py-2 text-sm text-muted-foreground", className)}>
        No organization
      </span>
    );
  }
  const selected = organizations.find((org) => org.id === value) ?? organizations[0];
  return (
    <label className={cn("relative inline-flex items-center", className)}>
      <span className="sr-only">Active organization</span>
      <select
        aria-label="Active organization"
        className="h-10 appearance-none rounded-md border border-input bg-background py-2 pl-3 pr-9 text-sm font-medium shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
        value={selected?.id ?? ""}
        onChange={(event) => onChange(event.target.value)}
      >
        {organizations.map((org) => (
          <option key={org.id} value={org.id}>
            {org.name} ({org.role})
          </option>
        ))}
      </select>
      <ChevronsUpDown className="pointer-events-none absolute right-2 h-4 w-4 text-muted-foreground" />
    </label>
  );
}
