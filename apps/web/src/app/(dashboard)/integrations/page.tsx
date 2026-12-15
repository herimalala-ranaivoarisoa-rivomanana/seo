"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  analyzeCatalogItem,
  apiPost,
  approveMetadataChange,
  connectGoogle,
  connectShopify,
  connectWordpress,
  fetchGoogleAuthorizeUrl,
  createMetadataChange,
  fetchCatalog,
  fetchIntegrations,
  fetchIntegrationsGuidance,
  fetchMetadataChanges,
  fetchProjects,
  fetchSeoIssues,
  fetchShopifyAuthorizeUrl,
  fetchWebsites,
  optimizeCatalogItemPreview,
  rejectMetadataChange,
  syncIntegration,
  type CatalogItemRecord,
  type IntegrationGuidance,
  type IntegrationStatusView,
  type SeoIssueRecord,
} from "@/lib/api";

const PROJECT_TYPE_OPTIONS = [
  { value: "ALL", label: "All project types" },
  { value: "ECOMMERCE", label: "E-commerce" },
  { value: "SAAS", label: "SaaS" },
  { value: "CONTENT", label: "Content" },
  { value: "LOCAL", label: "Local" },
] as const;

const GUIDANCE_TITLES: Record<string, string> = {
  WORDPRESS: "WordPress",
  SHOPIFY: "Shopify",
  GSC: "Google Search Console",
  GA4: "Google Analytics 4",
  CRAWLER: "Built-in Web Crawler",
};

/** Client-side fallback guidance when the API field is absent (older rows). */
function supportedTypesFor(integration: IntegrationStatusView): string[] {
  if (integration.supportedProjectTypes && integration.supportedProjectTypes.length > 0) {
    return integration.supportedProjectTypes;
  }
  if (integration.type === "SHOPIFY") return ["ECOMMERCE"];
  if (integration.type === "WORDPRESS") return ["CONTENT", "LOCAL", "SAAS"];
  return ["ECOMMERCE", "SAAS", "CONTENT", "LOCAL"];
}

function stateBadge(integration: IntegrationStatusView) {
  if (!integration.configured) return <Badge variant="outline">Unconfigured · Demo</Badge>;
  if (integration.connectionState === "connected") return <Badge variant="success">Connected</Badge>;
  if (integration.connectionState === "error") return <Badge variant="destructive">Error</Badge>;
  return <Badge variant="warning">{integration.connectionState}</Badge>;
}

/**
 * CMS Integrations (Module 3): Shopify & WordPress connection setup with
 * encrypted credentials, explicit configured/unconfigured/demo status,
 * catalog import (sync via worker), Product Optimizer, and human-approved
 * metadata changes with before/after previews — nothing is applied to the
 * CMS until an approver clicks Approve.
 */
export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [selectedIntegrationId, setSelectedIntegrationId] = useState<string | null>(null);
  const [projectTypeFilter, setProjectTypeFilter] = useState<string>("ALL");

  // Shopify OAuth callback: ?shop=...&code=... lands back here after consent.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shop = params.get("shop");
    const code = params.get("code");
    if (shop && code) {
      void (async () => {
        try {
          await apiPost("/integrations/shopify/callback", { shop, code });
          setBanner("Shopify connected via OAuth.");
          window.history.replaceState({}, "", "/integrations");
          await queryClient.invalidateQueries({ queryKey: ["integrations"] });
        } catch (error) {
          setBanner(error instanceof Error ? error.message : "Shopify OAuth callback failed");
        }
      })();
    }
    // Runs once on mount by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const integrationsQuery = useQuery({ queryKey: ["integrations"], queryFn: fetchIntegrations });
  const guidanceQuery = useQuery({ queryKey: ["integrations-guidance"], queryFn: fetchIntegrationsGuidance });
  const projectsQuery = useQuery({ queryKey: ["projects"], queryFn: fetchProjects });

  // WordPress form state
  const [wpSiteUrl, setWpSiteUrl] = useState("");
  const [wpUsername, setWpUsername] = useState("");
  const [wpPassword, setWpPassword] = useState("");
  const [wpProjectId, setWpProjectId] = useState("");
  // Shopify form state
  const [shopDomain, setShopDomain] = useState("");
  const [shopToken, setShopToken] = useState("");
  const [shopProjectId, setShopProjectId] = useState("");
  const [oauthMessage, setOauthMessage] = useState<string | null>(null);

  const wpWebsitesQuery = useQuery({
    queryKey: ["websites-for-wp", wpProjectId],
    queryFn: () => fetchWebsites(wpProjectId),
    enabled: wpProjectId.length > 0,
  });
  const [wpWebsiteId, setWpWebsiteId] = useState("");
  // Google (GSC/GA4) form state
  const [googleType, setGoogleType] = useState<"GSC" | "GA4">("GSC");
  const [googleAccessToken, setGoogleAccessToken] = useState("");
  const [googleRefreshToken, setGoogleRefreshToken] = useState("");
  const [googleSiteUrl, setGoogleSiteUrl] = useState("");
  const [googlePropertyId, setGooglePropertyId] = useState("");
  const [googleProjectId, setGoogleProjectId] = useState("");
  const [googleWebsiteId, setGoogleWebsiteId] = useState("");
  const [googleOauthMessage, setGoogleOauthMessage] = useState<string | null>(null);

  const googleWebsitesQuery = useQuery({
    queryKey: ["websites-for-google", googleProjectId],
    queryFn: () => fetchWebsites(googleProjectId),
    enabled: googleProjectId.length > 0,
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["integrations"] });
    await queryClient.invalidateQueries({ queryKey: ["catalog", selectedIntegrationId] });
    await queryClient.invalidateQueries({ queryKey: ["metadata-changes", selectedIntegrationId] });
  };

  const connectGoogleMutation = useMutation({
    mutationFn: () =>
      connectGoogle({
        type: googleType,
        accessToken: googleAccessToken.trim(),
        ...(googleRefreshToken.trim() ? { refreshToken: googleRefreshToken.trim() } : {}),
        ...(googleType === "GSC" && googleSiteUrl.trim() ? { siteUrl: googleSiteUrl.trim() } : {}),
        ...(googleType === "GA4" && googlePropertyId.trim() ? { propertyId: googlePropertyId.trim() } : {}),
        ...(googleProjectId ? { projectId: googleProjectId } : {}),
        ...(googleWebsiteId ? { websiteId: googleWebsiteId } : {}),
      }),
    onSuccess: async (result) => {
      setGoogleAccessToken("");
      setGoogleRefreshToken("");
      setBanner(
        result.connectionState === "connected"
          ? `Google ${googleType} connected (${result.healthDetail ?? "verified"}). Run Sync to import data.`
          : `Google ${googleType} saved but health check failed: ${result.message}`,
      );
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Google connection failed"),
  });

  const googleOauthMutation = useMutation({
    mutationFn: () => fetchGoogleAuthorizeUrl(googleType, `${window.location.origin}/integrations`),
    onSuccess: (result) => {
      if (result.url) {
        window.location.href = result.url;
      } else {
        setGoogleOauthMessage(result.message);
      }
    },
    onError: (e) => setGoogleOauthMessage(e instanceof Error ? e.message : "Google OAuth unavailable"),
  });

  const connectWpMutation = useMutation({
    mutationFn: () =>
      connectWordpress({
        siteUrl: wpSiteUrl.trim(),
        username: wpUsername.trim(),
        applicationPassword: wpPassword,
        ...(wpProjectId ? { projectId: wpProjectId } : {}),
        ...(wpWebsiteId ? { websiteId: wpWebsiteId } : {}),
      }),
    onSuccess: async (result) => {
      setBanner(
        result.connectionState === "connected"
          ? `WordPress connected (${result.healthDetail ?? "OK"}). Run Sync to import posts/pages.`
          : `WordPress saved but health check failed: ${result.message}`,
      );
      setWpPassword("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "WordPress connection failed"),
  });

  const connectShopifyMutation = useMutation({
    mutationFn: () =>
      connectShopify({
        shopDomain: shopDomain.trim().toLowerCase(),
        accessToken: shopToken.trim(),
        ...(shopProjectId ? { projectId: shopProjectId } : {}),
      }),
    onSuccess: async (result) => {
      setBanner(
        result.connectionState === "connected"
          ? `Shopify connected (${result.healthDetail ?? "OK"}). Run Sync to import products/collections/pages.`
          : `Shopify saved but health check failed: ${result.message}`,
      );
      setShopToken("");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Shopify connection failed"),
  });

  const oauthMutation = useMutation({
    mutationFn: () => fetchShopifyAuthorizeUrl(shopDomain.trim().toLowerCase(), `${window.location.origin}/integrations`),
    onSuccess: (result) => {
      if (result.url) {
        window.location.href = result.url;
      } else {
        setOauthMessage(result.message);
      }
    },
    onError: (e) => setOauthMessage(e instanceof Error ? e.message : "OAuth unavailable"),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => syncIntegration(id),
    onSuccess: async () => {
      setBanner("Sync queued — the worker imports the catalog in the background; refresh in a few seconds.");
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Sync failed to queue"),
  });

  const integrations = integrationsQuery.data ?? [];
  const selected = integrations.find((i) => i.id === selectedIntegrationId) ?? integrations[0] ?? null;
  const selectedId = selected?.id ?? null;

  const catalogQuery = useQuery({
    queryKey: ["catalog", selectedId],
    queryFn: () => fetchCatalog(selectedId as string),
    enabled: Boolean(selectedId),
  });
  const changesQuery = useQuery({
    queryKey: ["metadata-changes", selectedId],
    queryFn: () => fetchMetadataChanges(selectedId as string),
    enabled: Boolean(selectedId),
  });

  // Product optimizer panel state
  const [optimizedItem, setOptimizedItem] = useState<CatalogItemRecord | null>(null);
  const [optimizerIssues, setOptimizerIssues] = useState<SeoIssueRecord[]>([]);
  const previewMutation = useMutation({
    mutationFn: (item: CatalogItemRecord) => optimizeCatalogItemPreview(item.id),
    onSuccess: (result, item) => {
      setOptimizedItem(item);
      setOptimizerIssues((result.issues ?? []) as SeoIssueRecord[]);
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Optimizer preview failed"),
  });
  const analyzeMutation = useMutation({
    mutationFn: (item: CatalogItemRecord) => analyzeCatalogItem(item.id),
    onSuccess: async (result, item) => {
      setOptimizedItem(item);
      setOptimizerIssues((result.issues ?? []) as SeoIssueRecord[]);
      setBanner("Product analysis saved — issues and a recommendation were recorded.");
      await queryClient.invalidateQueries({ queryKey: ["ec-issues"] });
      await queryClient.invalidateQueries({ queryKey: ["seo-issues-top"] });
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Analysis failed"),
  });

  // Metadata change modal state
  const [changeItem, setChangeItem] = useState<CatalogItemRecord | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");

  function openChangeModal(item: CatalogItemRecord): void {
    setChangeItem(item);
    setNewTitle(item.seoTitle ?? item.title);
    setNewDescription(item.seoDescription ?? item.description ?? "");
  }

  const createChangeMutation = useMutation({
    mutationFn: () =>
      createMetadataChange(selectedId as string, {
        catalogItemId: changeItem?.id as string,
        ...(newTitle ? { title: newTitle } : {}),
        ...(newDescription ? { description: newDescription } : {}),
      }),
    onSuccess: async () => {
      setChangeItem(null);
      setBanner("Change proposed — it is PENDING_APPROVAL and has NOT been applied to the CMS yet.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Change proposal failed"),
  });

  const approveMutation = useMutation({
    mutationFn: (changeId: string) => approveMetadataChange(changeId),
    onSuccess: async (change) => {
      setBanner(
        change.status === "APPLIED"
          ? "Change approved and applied to the CMS."
          : `Approval attempted — change status is ${change.status}${change.error ? `: ${change.error}` : ""}`,
      );
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Approval failed"),
  });

  const rejectMutation = useMutation({
    mutationFn: (changeId: string) => rejectMetadataChange(changeId),
    onSuccess: async () => {
      setBanner("Change rejected — the CMS was not modified.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Rejection failed"),
  });

  const beforeTitle = changeItem ? changeItem.seoTitle ?? changeItem.title : "";
  const beforeDescription = changeItem ? changeItem.seoDescription ?? changeItem.description ?? "" : "";

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">CMS Integrations</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Connect Shopify or WordPress with encrypted credentials, import catalogs, optimize products, and apply
          metadata updates only after human approval (before/after snapshots are always recorded).
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      {integrations.length === 0 && !integrationsQuery.isPending ? (
        <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Demo state: no CMS is connected yet. Connect Shopify or WordPress below — until credentials are configured,
          catalogs stay empty and nothing is fabricated.
        </p>
      ) : null}

      {/* Project-type harmonization: callout + guidance cards + filter */}
      <p role="note" className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-100">
        <strong>LOCAL businesses and custom/headless CONTENT sites</strong> without WordPress or Shopify don’t need a
        CMS connection: they are analyzed directly via the <strong>Built-in Web Crawler</strong>, the{" "}
        <strong>Structured Data Analyzer</strong> (including prioritized LocalBusiness checks for LOCAL projects), and{" "}
        <strong>Google Search Console</strong> — OAuth connector available now; connect below to sync Search Console data.
      </p>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Which integration for which project type?</h2>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Filter by project type</span>
            <select
              aria-label="Filter integrations by project type"
              className={inputClasses}
              value={projectTypeFilter}
              onChange={(e) => setProjectTypeFilter(e.target.value)}
            >
              {PROJECT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
        </div>
        {guidanceQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading guidance…</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {(guidanceQuery.data ?? [])
              .filter((entry: IntegrationGuidance) => projectTypeFilter === "ALL" || entry.supportedProjectTypes.includes(projectTypeFilter))
              .map((entry: IntegrationGuidance) => (
                <article key={entry.type} className="rounded-md border p-3 text-sm">
                  <div className="mb-1 flex flex-wrap items-center gap-1">
                    <h3 className="font-medium">{GUIDANCE_TITLES[entry.type] ?? entry.type}</h3>
                  </div>
                  <div className="mb-2 flex flex-wrap gap-1">
                    {entry.supportedProjectTypes.length >= 4 ? (
                      <Badge variant="default">ALL TYPES</Badge>
                    ) : (
                      entry.supportedProjectTypes.map((t) => (
                        <Badge key={t} variant={entry.recommendedProjectTypes.includes(t) ? "default" : "outline"}>{t}</Badge>
                      ))
                    )}
                    {entry.status === "builtin" ? <Badge variant="success">ACTIVE BY DEFAULT</Badge> : null}
                    {entry.status === "planned" ? <Badge variant="warning">Planned</Badge> : null}
                    {entry.status === "available" ? <Badge variant="success">AVAILABLE</Badge> : null}
                    {entry.type === "WORDPRESS" ? <Badge variant="secondary">Blog</Badge> : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{entry.guidanceNote}</p>
                </article>
              ))}
          </div>
        )}
        {guidanceQuery.data &&
        (guidanceQuery.data ?? []).filter((e: IntegrationGuidance) => projectTypeFilter === "ALL" || e.supportedProjectTypes.includes(projectTypeFilter)).length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing matches this project-type filter.</p>
        ) : null}
      </div>

      {/* Connection status list */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Connections</h2>
        {integrationsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading integrations…</p>
        ) : integrations.length === 0 ? (
          <p className="text-sm text-muted-foreground">No integrations configured.</p>
        ) : (
          <ul className="divide-y text-sm">
            {integrations
              .filter(
                (integration) =>
                  projectTypeFilter === "ALL" || supportedTypesFor(integration).includes(projectTypeFilter),
              )
              .map((integration) => (
              <li key={integration.id} className="flex flex-wrap items-center gap-2 py-2">
                <button
                  type="button"
                  className={`font-medium ${selectedId === integration.id ? "underline" : "hover:underline"}`}
                  onClick={() => setSelectedIntegrationId(integration.id)}
                >
                  {integration.name}
                </button>
                <Badge variant="secondary">{integration.type}</Badge>
                {supportedTypesFor(integration).length >= 4 ? (
                  <Badge>ALL TYPES</Badge>
                ) : (
                  supportedTypesFor(integration).map((t) => (
                    <Badge key={t} variant={integration.recommendedProjectTypes?.includes(t) ? "default" : "outline"}>
                      {t}
                    </Badge>
                  ))
                )}
                {stateBadge(integration)}
                <span className="text-xs text-muted-foreground">
                  {integration.lastSyncAt ? `Last sync ${new Date(integration.lastSyncAt).toLocaleString()}` : "Never synced"}
                </span>
                <span className="ml-auto flex gap-2">
                  <Button variant="outline" size="sm" disabled={syncMutation.isPending || !integration.configured} onClick={() => syncMutation.mutate(integration.id)}>
                    Sync now
                  </Button>
                </span>
                <span className="w-full text-xs text-muted-foreground">{integration.message}</span>
              </li>
            ))}
          </ul>
        )}
        {projectTypeFilter !== "ALL" &&
        integrations.filter((i) => supportedTypesFor(i).includes(projectTypeFilter)).length === 0 &&
        integrations.length > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No connections support {projectTypeFilter} projects — the Built-in Web Crawler still covers you by default.
          </p>
        ) : null}
      </div>

      {/* Google Search Console & GA4 (universal — OAuth connectors available) */}
      <form
        className="space-y-3 rounded-lg border bg-card p-4 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          connectGoogleMutation.mutate();
        }}
      >
        <h2 className="font-medium">Connect Google Search Console &amp; GA4</h2>
        <div className="flex flex-wrap gap-1">
          <Badge>ALL TYPES</Badge>
          <Badge variant="outline">ECOMMERCE</Badge>
          <Badge variant="outline">SAAS</Badge>
          <Badge variant="outline">CONTENT</Badge>
          <Badge variant="outline">LOCAL</Badge>
          <Badge variant="success">AVAILABLE — OAuth CONNECTED VIA GOOGLE</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Universal across every project type. Paste tokens from Google OAuth (refresh token enables automatic
          refresh during syncs), or use the OAuth button when the server GOOGLE_CLIENT_ID is configured. Tokens are
          encrypted at rest and verified live on connect.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="google-type" className="text-sm font-medium">Property type</label>
            <select id="google-type" className={inputClasses} value={googleType} onChange={(e) => setGoogleType(e.target.value as "GSC" | "GA4")}>
              <option value="GSC">Google Search Console</option>
              <option value="GA4">Google Analytics 4</option>
            </select>
          </div>
          {googleType === "GSC" ? (
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor="google-site" className="text-sm font-medium">GSC property (URL-prefix or domain)</label>
              <Input id="google-site" placeholder="https://example.com/ or sc-domain:example.com" value={googleSiteUrl} onChange={(e) => setGoogleSiteUrl(e.target.value)} />
            </div>
          ) : (
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor="google-property" className="text-sm font-medium">GA4 property ID</label>
              <Input id="google-property" placeholder="123456789 or properties/123456789" value={googlePropertyId} onChange={(e) => setGooglePropertyId(e.target.value)} />
            </div>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="google-access" className="text-sm font-medium">Access token</label>
            <Input id="google-access" type="password" autoComplete="new-password" value={googleAccessToken} onChange={(e) => setGoogleAccessToken(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="google-refresh" className="text-sm font-medium">Refresh token (recommended)</label>
            <Input id="google-refresh" type="password" autoComplete="new-password" value={googleRefreshToken} onChange={(e) => setGoogleRefreshToken(e.target.value)} />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="google-project" className="text-sm font-medium">Project</label>
            <select id="google-project" className={inputClasses} value={googleProjectId} onChange={(e) => setGoogleProjectId(e.target.value)}>
              <option value="">No project</option>
              {(projectsQuery.data ?? []).map((project) => (
                <option key={project.id} value={project.id}>{project.name} ({project.type})</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="google-website" className="text-sm font-medium">Website (sync target)</label>
            <select id="google-website" className={inputClasses} value={googleWebsiteId} onChange={(e) => setGoogleWebsiteId(e.target.value)}>
              <option value="">Select after choosing a project…</option>
              {(googleWebsitesQuery.data ?? []).map((website) => (
                <option key={website.id} value={website.id}>{website.name} — {website.url}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={connectGoogleMutation.isPending || !googleAccessToken.trim()}>
            {connectGoogleMutation.isPending ? "Connecting…" : `Connect ${googleType}`}
          </Button>
          <Button type="button" variant="outline" disabled={googleOauthMutation.isPending} onClick={() => googleOauthMutation.mutate()}>
            Connect via Google OAuth
          </Button>
        </div>
        {googleOauthMessage ? <p className="text-xs text-amber-700 dark:text-amber-300">{googleOauthMessage}</p> : null}
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* WordPress form */}
        <form
          className="space-y-3 rounded-lg border bg-card p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            connectWpMutation.mutate();
          }}
        >
          <h2 className="font-medium">Connect WordPress</h2>
          <div className="space-y-1">
            <label htmlFor="wp-site" className="text-sm font-medium">Site URL</label>
            <Input id="wp-site" placeholder="https://your-site.example.com" value={wpSiteUrl} onChange={(e) => setWpSiteUrl(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="wp-user" className="text-sm font-medium">Username</label>
              <Input id="wp-user" autoComplete="username" value={wpUsername} onChange={(e) => setWpUsername(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label htmlFor="wp-pass" className="text-sm font-medium">Application Password</label>
              <Input id="wp-pass" type="password" autoComplete="new-password" value={wpPassword} onChange={(e) => setWpPassword(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="wp-project" className="text-sm font-medium">Project (for imported pages)</label>
              <select id="wp-project" className={inputClasses} value={wpProjectId} onChange={(e) => setWpProjectId(e.target.value)}>
                <option value="">No project</option>
                {(projectsQuery.data ?? []).map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="wp-website" className="text-sm font-medium">Website</label>
              <select id="wp-website" className={inputClasses} value={wpWebsiteId} onChange={(e) => setWpWebsiteId(e.target.value)}>
                <option value="">No website mapping</option>
                {(wpWebsitesQuery.data ?? []).map((website) => (
                  <option key={website.id} value={website.id}>{website.name} — {website.url}</option>
                ))}
              </select>
            </div>
          </div>
          <Button type="submit" disabled={connectWpMutation.isPending || !wpSiteUrl.trim() || !wpUsername.trim() || !wpPassword}>
            {connectWpMutation.isPending ? "Connecting…" : "Connect WordPress"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Credentials are encrypted at rest (AES-256-GCM) and verified live against the WP REST API.
          </p>
        </form>

        {/* Shopify form */}
        <form
          className="space-y-3 rounded-lg border bg-card p-4 shadow-sm"
          onSubmit={(e) => {
            e.preventDefault();
            connectShopifyMutation.mutate();
          }}
        >
          <h2 className="font-medium">Connect Shopify</h2>
          <div className="space-y-1">
            <label htmlFor="shop-domain" className="text-sm font-medium">Shop domain</label>
            <Input id="shop-domain" placeholder="your-store.myshopify.com" value={shopDomain} onChange={(e) => setShopDomain(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="shop-token" className="text-sm font-medium">Admin API access token</label>
            <Input id="shop-token" type="password" autoComplete="new-password" value={shopToken} onChange={(e) => setShopToken(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="shop-project" className="text-sm font-medium">Project</label>
            <select id="shop-project" className={inputClasses} value={shopProjectId} onChange={(e) => setShopProjectId(e.target.value)}>
              <option value="">No project</option>
              {(projectsQuery.data ?? []).map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={connectShopifyMutation.isPending || !shopDomain.trim() || !shopToken}>
              {connectShopifyMutation.isPending ? "Connecting…" : "Connect with token"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!shopDomain.trim() || oauthMutation.isPending}
              onClick={() => oauthMutation.mutate()}
            >
              Connect via OAuth
            </Button>
          </div>
          {oauthMessage ? <p className="text-xs text-amber-700 dark:text-amber-300">{oauthMessage}</p> : null}
          <p className="text-xs text-muted-foreground">
            Token connections are verified live against the Admin API. OAuth requires SHOPIFY_CLIENT_ID to be
            configured on the server — otherwise use a manual token.
          </p>
        </form>
      </div>

      {/* Selected integration: catalog + optimizer + history */}
      {selected ? (
        <div className="space-y-4">
          <div className="rounded-lg border bg-card p-4 shadow-sm">
            <h2 className="mb-2 font-medium">Catalog — {selected.name}</h2>
            {catalogQuery.isPending ? (
              <p className="text-sm text-muted-foreground">Loading catalog…</p>
            ) : (catalogQuery.data?.items ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No items imported yet. Click “Sync now” above — the worker imports products, collections and pages in
                the background.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/50 text-left">
                    <tr>
                      <th className="px-3 py-2 font-medium">Title</th>
                      <th className="px-3 py-2 font-medium">Kind</th>
                      <th className="px-3 py-2 font-medium">Price</th>
                      <th className="px-3 py-2 font-medium">Available</th>
                      <th className="px-3 py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(catalogQuery.data?.items ?? []).map((item) => (
                      <tr key={item.id} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          <span className="font-medium">{item.title}</span>
                          {item.url ? <span className="block font-mono text-xs text-muted-foreground">{item.url}</span> : null}
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant="secondary">{item.kind}</Badge>
                        </td>
                        <td className="px-3 py-2">{item.price !== null ? `${item.price} ${item.currency ?? ""}`.trim() : "—"}</td>
                        <td className="px-3 py-2">{item.available ? "Yes" : "No"}</td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-2">
                            <Button variant="outline" size="sm" disabled={previewMutation.isPending} onClick={() => previewMutation.mutate(item)}>
                              Optimize
                            </Button>
                            <Button size="sm" onClick={() => openChangeModal(item)}>
                              Propose metadata change
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {optimizedItem ? (
            <div className="rounded-lg border bg-card p-4 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="font-medium">Product optimizer — {optimizedItem.title}</h2>
                <Button size="sm" variant="outline" disabled={analyzeMutation.isPending} onClick={() => analyzeMutation.mutate(optimizedItem)}>
                  {analyzeMutation.isPending ? "Analyzing…" : "Save analysis (issues + recommendation)"}
                </Button>
              </div>
              {optimizerIssues.length === 0 ? (
                <p className="text-sm text-muted-foreground">No optimizer issues found for this item.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {optimizerIssues.map((issue, index) => (
                    <li key={index} className="rounded-md border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={issue.severity === "HIGH" || issue.severity === "CRITICAL" ? "destructive" : issue.severity === "MEDIUM" ? "warning" : "secondary"}>
                          {issue.severity}
                        </Badge>
                        <span className="font-medium">{issue.title}</span>
                        <span className="font-mono text-xs text-muted-foreground">{issue.type}</span>
                      </div>
                      <p className="mt-1 max-w-3xl">{issue.description}</p>
                      <p className="mt-1 max-w-3xl text-muted-foreground">
                        <span className="font-medium text-foreground">Fix: </span>
                        {issue.solution}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <div className="rounded-lg border bg-card p-4 shadow-sm">
            <h2 className="mb-2 font-medium">Metadata change history (human approval required before anything is applied)</h2>
            {changesQuery.isPending ? (
              <p className="text-sm text-muted-foreground">Loading history…</p>
            ) : (changesQuery.data?.items ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No changes proposed yet. Use “Propose metadata change” on a catalog item.</p>
            ) : (
              <ul className="divide-y text-sm">
                {(changesQuery.data?.items ?? []).map((change) => (
                  <li key={change.id} className="space-y-1 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{change.catalogItem?.title ?? change.externalId}</span>
                      <Badge variant="outline">{change.targetType}</Badge>
                      <Badge variant={change.status === "APPLIED" ? "success" : change.status === "FAILED" ? "destructive" : change.status === "REJECTED" ? "outline" : "warning"}>
                        {change.status.replace("_", " ")}
                      </Badge>
                      {change.status === "PENDING_APPROVAL" ? (
                        <span className="ml-auto flex gap-2">
                          <Button size="sm" disabled={approveMutation.isPending} onClick={() => approveMutation.mutate(change.id)}>
                            Approve & apply
                          </Button>
                          <Button variant="outline" size="sm" disabled={rejectMutation.isPending} onClick={() => rejectMutation.mutate(change.id)}>
                            Reject
                          </Button>
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Before: “{change.beforeState.title ?? "—"}” → After: “{change.afterState.title ?? "—"}”
                      {change.error ? ` · Error: ${change.error}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* Before/after approval modal */}
      {changeItem ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Propose metadata change">
          <div className="w-full max-w-xl rounded-lg bg-card p-5 shadow-lg">
            <h2 className="mb-1 text-lg font-semibold">Propose metadata change — {changeItem.title}</h2>
            <p className="mb-4 text-sm text-muted-foreground">
              This only creates a <strong>pending approval</strong>. Nothing is written to the CMS until an approver
              clicks “Approve & apply” in the history above.
            </p>
            <div className="space-y-3">
              <div>
                <label htmlFor="change-title-before" className="text-sm font-medium">Current SEO title</label>
                <Input id="change-title-before" value={beforeTitle} readOnly disabled />
              </div>
              <div>
                <label htmlFor="change-title" className="text-sm font-medium">New SEO title</label>
                <Input id="change-title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Leave unchanged to keep current" />
                {newTitle && newTitle !== beforeTitle ? <p className="mt-1 text-xs text-emerald-700">Will change to: “{newTitle}”</p> : null}
              </div>
              <div>
                <label htmlFor="change-desc-before" className="text-sm font-medium">Current meta description</label>
                <Input id="change-desc-before" value={beforeDescription} readOnly disabled />
              </div>
              <div>
                <label htmlFor="change-desc" className="text-sm font-medium">New meta description</label>
                <textarea
                  id="change-desc"
                  className="h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Leave unchanged to keep current"
                />
                {newDescription && newDescription !== beforeDescription ? (
                  <p className="mt-1 text-xs text-emerald-700">Will change to: “{newDescription}”</p>
                ) : null}
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setChangeItem(null)}>
                Cancel
              </Button>
              <Button
                disabled={createChangeMutation.isPending || (!newTitle.trim() && !newDescription.trim())}
                onClick={() => createChangeMutation.mutate()}
              >
                {createChangeMutation.isPending ? "Submitting…" : "Submit for approval"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
