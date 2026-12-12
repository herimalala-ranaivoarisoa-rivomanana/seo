"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchMe,
  fetchOrganizationUsage,
  getOrganizationId,
  setOrganizationId,
  type OrganizationUsage,
} from "@/lib/api";

/**
 * Dashboard home: live, tenant-scoped usage counters for the organization
 * selected in the switcher. Module workspaces (crawl, keywords, audits…)
 * arrive in Phases 2–8; until then this page reports real foundation data.
 */
export default function DashboardPage() {
  const [usage, setUsage] = useState<OrganizationUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const organizationId = getOrganizationId();
      if (!organizationId) {
        // Resolve the caller's first organization via /auth/me.
        const me = await fetchMe();
        const first = me.organizations[0];
        if (!first) {
          setUsage(null);
          setLoading(false);
          return;
        }
        // Persist first so the request carries X-Organization-ID (required by the API guard).
        setOrganizationId(first.id);
        setUsage(await fetchOrganizationUsage(first.id));
      } else {
        setUsage(await fetchOrganizationUsage(organizationId));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load usage");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const handler = () => void load();
    window.addEventListener("seo:organization-changed", handler);
    return () => window.removeEventListener("seo:organization-changed", handler);
  }, [load]);

  const cards: Array<{ label: string; value: number | string }> = [
    { label: "Projects", value: usage?.projects ?? "—" },
    { label: "Websites", value: usage?.websites ?? "—" },
    { label: "Crawled pages", value: usage?.pages ?? "—" },
    { label: "Crawl sessions", value: usage?.crawlSessions ?? "—" },
  ];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Foundations are live — authentication, multi-tenancy and RBAC. SEO modules land in the following phases.
        </p>
      </div>
      {error ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded-lg border bg-card p-4 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold">{loading ? "…" : card.value}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
