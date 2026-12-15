"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Bell, LogOut } from "lucide-react";
import Link from "next/link";
import { OrganizationSwitcher } from "@/components/org-switcher";
import { QueryProvider } from "@/components/query-provider";
import { Button } from "@/components/ui/button";
import {
  apiPost,
  clearSession,
  fetchMe,
  fetchUnreadNotificationCount,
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
  const pathname = usePathname() ?? "";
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
      <main className="mx-auto max-w-6xl space-y-4 p-6" aria-busy="true" aria-label="Loading workspace">
        <div className="h-8 w-56 animate-pulse rounded bg-muted" />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        </div>
        <div className="h-40 animate-pulse rounded-lg bg-muted" />
        {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
      </main>
    );
  }

  const segments = pathname.split("/").filter(Boolean);
  const projectId = segments[0] === "projects" && segments[1] ? segments[1] : null;

  return (
    <QueryProvider>
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 border-r bg-card md:flex md:flex-col">
          <div className="border-b px-4 py-3 text-base font-semibold">SEO Intelligence</div>
          <nav className="flex-1 space-y-6 overflow-y-auto p-3 text-sm" aria-label="Primary">
            <NavSection title="Overview">
              <NavLink href="/dashboard" label="Dashboard" pathname={pathname} />
              <NavLink href="/projects" label="Projects" pathname={pathname} />
              <NavLink href="/recommendations" label="Recommendation Center" pathname={pathname} />
              <NavLink href="/notifications" label="Notifications" pathname={pathname} />
            </NavSection>
            <NavSection title="AI & Automation">
              {projectId ? (
                <>
                  <NavLink href={`/projects/${projectId}/ai-automation/agents`} label="AI Agents" pathname={pathname} />
                  <NavLink href={`/projects/${projectId}/ai-automation/mcp-tools`} label="MCP Tools Explorer" pathname={pathname} />
                  <NavLink href={`/projects/${projectId}/ai-automation/workflows`} label="Workflows & Approvals" pathname={pathname} />
                </>
              ) : (
                <NavLink href="/projects" label="AI & Automation (pick a project)" pathname={pathname} exact />
              )}
            </NavSection>
            <NavSection title="Workspace">
              <NavLink href={projectId ? `/projects/${projectId}` : "/projects"} label={projectId ? "Project Analytics" : "Analytics (pick a project)"} pathname={pathname} exact />
              <NavLink href="/integrations" label="Integrations" pathname={pathname} />
            </NavSection>
            <NavSection title="Settings">
              <NavLink href="/settings/profile" label="Profile" pathname={pathname} />
              <NavLink href="/settings/organization" label="Organization" pathname={pathname} />
              <NavLink href="/settings/members" label="Members" pathname={pathname} />
              <NavLink href="/settings/permissions" label="Permissions" pathname={pathname} />
              <NavLink href="/settings/api-credentials" label="API Credentials" pathname={pathname} />
              <NavLink href="/settings/billing" label="Billing & Quotas" pathname={pathname} />
            </NavSection>
          </nav>
          <div className="border-t p-3 text-xs text-muted-foreground">
            Signed in as {profile.email}
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-3">
            <span className="text-base font-semibold md:hidden">SEO Intelligence</span>
            <OrganizationSwitcher
              organizations={profile.organizations}
              value={activeOrganizationId}
              onChange={handleOrganizationChange}
            />
            <nav className="flex items-center gap-1 text-sm md:hidden" aria-label="Primary mobile">
              <Link href="/dashboard" className="rounded-md px-2 py-1 font-medium hover:bg-accent">Dashboard</Link>
              <Link href="/projects" className="rounded-md px-2 py-1 font-medium hover:bg-accent">Projects</Link>
              <Link href="/recommendations" className="rounded-md px-2 py-1 font-medium hover:bg-accent">Recommendations</Link>
              <Link href="/settings/billing" className="rounded-md px-2 py-1 font-medium hover:bg-accent">Settings</Link>
            </nav>
            <span className="ml-auto flex items-center gap-2">
              <NotificationBell organizationId={activeOrganizationId} />
              <span className="hidden text-sm text-muted-foreground sm:inline">{profile.email}</span>
              <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
                Log out
              </Button>
            </span>
          </header>
          <Breadcrumbs pathname={pathname} />
          <main className="mx-auto w-full max-w-6xl p-4 sm:p-6">{children}</main>
        </div>
      </div>
    </QueryProvider>
  );
}

function NavSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function NavLink({ href, label, pathname, exact }: { href: string; label: string; pathname: string; exact?: boolean }) {
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`block rounded-md px-2 py-1.5 font-medium hover:bg-accent ${active ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`}
    >
      {label}
    </Link>
  );
}

/** Header notification bell with live unread badge (polls every 30s). */
function NotificationBell({ organizationId }: { organizationId: string | null }) {
  const { data } = useQuery({
    queryKey: ["notifications-unread", organizationId],
    queryFn: fetchUnreadNotificationCount,
    enabled: Boolean(organizationId),
    refetchInterval: 30_000,
  });
  const unread = data?.unread ?? 0;
  return (
    <Link
      href="/notifications"
      aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
      className="relative rounded-md p-2 hover:bg-accent"
    >
      <Bell className="h-5 w-5" />
      {unread > 0 ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}

const CRUMB_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  projects: "Projects",
  websites: "Websites",
  recommendations: "Recommendation Center",
  notifications: "Notifications",
  integrations: "Integrations",
  settings: "Settings",
  profile: "Profile",
  organization: "Organization",
  members: "Members",
  permissions: "Permissions",
  "api-credentials": "API Credentials",
  billing: "Billing & Quotas",
  "ai-automation": "AI & Automation",
  agents: "AI Agents",
  "mcp-tools": "MCP Tools Explorer",
  workflows: "Workflows & Approvals",
  reports: "Reports Center",
  analytics: "Analytics",
  crawl: "Technical Audit",
  "technical-seo": "Technical SEO",
  keywords: "Keywords",
  ecommerce: "E-commerce",
  saas: "SaaS",
  aeo: "AEO",
  "ai-search": "AI Search",
  entities: "Entities",
};

function Breadcrumbs({ pathname }: { pathname: string }) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  let href = "";
  const crumbs = segments.map((segment, index) => {
    href = `${href}/${segment}`;
    const isId = /^[a-z0-9]{20,}$/i.test(segment) || segment.includes("@");
    const label = CRUMB_LABELS[segment] ?? (isId ? `${segment.slice(0, 8)}…` : segment);
    return { label, href, last: index === segments.length - 1 };
  });
  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1 border-b bg-muted/30 px-4 py-2 text-sm text-muted-foreground">
      {crumbs.map((crumb) =>
        crumb.last ? (
          <span key={crumb.href} aria-current="page" className="font-medium text-foreground">{crumb.label}</span>
        ) : (
          <span key={crumb.href} className="flex items-center gap-1">
            <Link href={crumb.href} className="hover:underline">{crumb.label}</Link>
            <span aria-hidden="true">/</span>
          </span>
        ),
      )}
    </nav>
  );
}
