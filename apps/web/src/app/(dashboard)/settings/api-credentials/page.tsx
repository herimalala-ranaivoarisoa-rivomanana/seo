"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchIntegrations } from "@/lib/api";

/**
 * Settings → API Credentials (Module 7): vault overview of every connected
 * integration credential. Keys are stored AES-256-GCM encrypted and are
 * never displayed — this page shows only type, status and sync health.
 */
export default function ApiCredentialsSettingsPage() {
  const integrationsQuery = useQuery({
    queryKey: ["integrations"],
    queryFn: fetchIntegrations,
  });

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — API Credentials</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          All provider credentials (CMS, Google, LLM…) are encrypted at rest with AES-256-GCM and are never shown in
          clear. Manage connections, rotation and disconnection from the Integrations workspace.
        </p>
      </header>

      {integrationsQuery.isLoading ? <div className="h-40 animate-pulse rounded-lg bg-muted" aria-busy="true" /> : null}
      {integrationsQuery.error ? (
        <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Failed to load credentials ({integrationsQuery.error instanceof Error ? integrationsQuery.error.message : "request failed"}).
        </p>
      ) : null}

      <section className="rounded-lg border p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">Connected credentials</h2>
          <Link href="/integrations">
            <Button size="sm" variant="outline">Manage in Integrations</Button>
          </Link>
        </div>
        <ul className="mt-3 divide-y text-sm">
          {(integrationsQuery.data ?? []).map((integration) => (
            <li key={integration.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{integration.name}</span>
              <Badge variant="outline">{integration.type}</Badge>
              <Badge
                variant={
                  integration.status === "CONNECTED" ? "default"
                  : integration.status === "ERROR" ? "destructive"
                  : "secondary"
                }
              >
                {integration.status}
              </Badge>
              <span className="ml-auto text-xs text-muted-foreground">
                credentials: encrypted (AES-256-GCM) · never displayed
                {integration.lastSyncAt ? ` · last sync ${new Date(integration.lastSyncAt).toLocaleString()}` : ""}
              </span>
            </li>
          ))}
        </ul>
        {integrationsQuery.data && integrationsQuery.data.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No credentials stored yet. Connect Shopify, WordPress, Google (GSC/GA4) or an LLM provider from{" "}
            <Link href="/integrations" className="underline">Integrations</Link> — keys are encrypted before persistence.
          </p>
        ) : null}
      </section>
    </div>
  );
}
