"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { OrganizationSwitcher } from "@/components/org-switcher";
import { QueryProvider } from "@/components/query-provider";
import { Button } from "@/components/ui/button";
import {
  apiPost,
  clearSession,
  fetchMe,
  getAccessToken,
  getOrganizationId,
  setOrganizationId,
  type UserProfile,
} from "@/lib/api";

/**
 * Dashboard shell: authentication gate, current-user load, organization
 * switcher (persisted selection) and logout. Domain navigation for
 * Modules 1–7 is added per phase — this layout deliberately ships no
 * dead links (SPEC.md §2: no fake features).
 */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!getAccessToken()) {
      router.replace("/login");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const me = await fetchMe();
        if (cancelled) return;
        setProfile(me);
        const stored = getOrganizationId();
        const initial =
          stored && me.organizations.some((org) => org.id === stored)
            ? stored
            : (me.organizations[0]?.id ?? null);
        if (initial) {
          setOrganizationId(initial);
          setActiveOrganizationId(initial);
          window.dispatchEvent(new CustomEvent("seo:organization-changed", { detail: initial }));
        }
      } catch (error) {
        if (cancelled) return;
        // Expired/invalid token: drop the session and return to login.
        clearSession();
        setLoadError(error instanceof Error ? error.message : "Failed to load profile");
        router.replace("/login");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const handleOrganizationChange = useCallback((organizationId: string) => {
    setOrganizationId(organizationId);
    setActiveOrganizationId(organizationId);
    // Reload tenant-scoped data with the new X-Organization-ID header.
    window.dispatchEvent(new CustomEvent("seo:organization-changed", { detail: organizationId }));
  }, []);

  async function handleLogout(): Promise<void> {
    try {
      await apiPost("/auth/logout", {});
    } catch {
      // Session is cleared locally regardless of the network outcome.
    }
    clearSession();
    router.push("/login");
  }

  if (!profile) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">{loadError ?? "Loading your workspace…"}</p>
      </main>
    );
  }

  return (
    <QueryProvider>
      <div className="min-h-screen">
        <header className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-3">
          <span className="text-base font-semibold">SEO Intelligence</span>
          <OrganizationSwitcher
            organizations={profile.organizations}
            value={activeOrganizationId}
            onChange={handleOrganizationChange}
          />
          <nav className="flex items-center gap-2 text-sm">
            <Link href="/dashboard" className="rounded-md px-2 py-1 font-medium hover:bg-accent">
              Dashboard
            </Link>
            <Link href="/projects" className="rounded-md px-2 py-1 font-medium hover:bg-accent">
              Projects
            </Link>
            <Link href="/integrations" className="rounded-md px-2 py-1 font-medium hover:bg-accent">
              Integrations
            </Link>
          </nav>
          <span className="ml-auto hidden text-sm text-muted-foreground sm:inline">{profile.email}</span>
          <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
            <LogOut className="h-4 w-4" />
            Log out
          </Button>
        </header>
        <main className="mx-auto w-full max-w-6xl p-4 sm:p-6">{children}</main>
      </div>
    </QueryProvider>
  );
}
