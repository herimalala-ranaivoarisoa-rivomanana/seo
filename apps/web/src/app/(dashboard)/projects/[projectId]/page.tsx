"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { createWebsiteSchema, type CreateWebsiteInput } from "@seo/validators";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import { apiGet, createWebsite, fetchProject, fetchWebsites } from "@/lib/api";

/** Project detail: websites management + links into Module 1 workspaces. */
export default function ProjectDetailPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const projectQuery = useQuery({ queryKey: ["project", projectId], queryFn: () => fetchProject(projectId) });
  const websitesQuery = useQuery({ queryKey: ["websites", projectId], queryFn: () => fetchWebsites(projectId) });
  const auditQuery = useQuery({
    queryKey: ["audit-summary", projectId],
    queryFn: () =>
      apiGet<{ latestAudit: { score: number; completedAt: string } | null }>(`/projects/${projectId}/audit-summary`),
  });

  const form = useForm<z.input<typeof createWebsiteSchema>, any, CreateWebsiteInput>({
    resolver: zodResolver(createWebsiteSchema),
    defaultValues: { type: "MAIN" },
  });

  const createMutation = useMutation({
    mutationFn: (values: CreateWebsiteInput) => createWebsite(projectId, values),
    onSuccess: async () => {
      form.reset({ url: "", name: "", type: "MAIN" });
      setServerError(null);
      await queryClient.invalidateQueries({ queryKey: ["websites", projectId] });
      await queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Create failed"),
  });

  if (projectQuery.isPending) {
    return <p className="text-sm text-muted-foreground">Loading project…</p>;
  }
  if (projectQuery.isError || !projectQuery.data) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {projectQuery.error instanceof Error ? projectQuery.error.message : "Project not found"}
      </p>
    );
  }
  const project = projectQuery.data;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/projects" className="text-sm text-muted-foreground hover:underline">
            ← All projects
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">{project.name}</h1>
          <p className="text-sm text-muted-foreground">
            <Badge variant="secondary" className="mr-2">{project.type}</Badge>
            {project.description ?? "No description yet."}
          </p>
          {auditQuery.data?.latestAudit ? (
            <p className="mt-1 text-sm">
              Latest SEO audit score: <strong>{auditQuery.data.latestAudit.score}/100</strong>
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">No SEO audit yet — audits arrive with the crawler (Phase 3).</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/projects/${projectId}/keywords`}>
            <Button variant="outline">Keyword Research</Button>
          </Link>
          <Link href={`/projects/${projectId}/content`}>
            <Button variant="outline">Content Strategy</Button>
          </Link>
          <Link href={`/projects/${projectId}/competitors`}>
            <Button variant="outline">Competitors</Button>
          </Link>
          <Link href={`/projects/${projectId}/backlinks`}>
            <Button variant="outline">Backlinks</Button>
          </Link>
          <Link href={`/projects/${projectId}/ai-visibility`}>
            <Button variant="outline">AI Visibility (GEO)</Button>
          </Link>
          <Link href={`/projects/${projectId}/entities`}>
            <Button variant="outline">Entity Registry</Button>
          </Link>
          <Link href={`/projects/${projectId}/reports`}>
            <Button variant="outline">Reports Center</Button>
          </Link>
          <Link href={`/projects/${projectId}/ai-automation/agents`}>
            <Button variant="outline">AI Agents</Button>
          </Link>
          <Link href={`/projects/${projectId}/ai-automation/mcp-tools`}>
            <Button variant="outline">MCP Tools Explorer</Button>
          </Link>
          <Link href={`/projects/${projectId}/ai-automation/workflows`}>
            <Button variant="outline">Workflows &amp; Approvals</Button>
          </Link>
          <Link href="/integrations">
            <Button variant="outline">CMS Integrations</Button>
          </Link>
        </div>
      </div>

      {serverError ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      ) : null}

      <form
        className="grid gap-3 rounded-lg border bg-card p-4 shadow-sm md:grid-cols-[2fr_1fr_1fr_auto]"
        onSubmit={(event) => void form.handleSubmit((values) => createMutation.mutate(values))(event)}
        noValidate
      >
        <div className="space-y-1">
          <label htmlFor="website-url" className="text-sm font-medium">Website URL</label>
          <Input id="website-url" placeholder="https://example.com" {...form.register("url")} />
          {form.formState.errors.url ? (
            <p className="text-xs text-destructive">{form.formState.errors.url.message}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <label htmlFor="website-name" className="text-sm font-medium">Display name</label>
          <Input id="website-name" placeholder="e.g. Main store" {...form.register("name")} />
          {form.formState.errors.name ? (
            <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <label htmlFor="website-type" className="text-sm font-medium">Type</label>
          <select id="website-type" className={inputClasses} {...form.register("type")}>
            <option value="MAIN">Main</option>
            <option value="SUBDOMAIN">Subdomain</option>
            <option value="STAGING">Staging</option>
          </select>
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Adding…" : "Add website"}
          </Button>
        </div>
      </form>

      {websitesQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading websites…</p>
      ) : websitesQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {websitesQuery.error instanceof Error ? websitesQuery.error.message : "Failed to load websites"}
        </p>
      ) : websitesQuery.data.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No websites yet. Add your first website above — the crawl visualizer and indexability inspector will
          light up once the crawler (Phase 3) discovers its pages.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Website</th>
                <th className="px-4 py-2 font-medium">Pages</th>
                <th className="px-4 py-2 font-medium">Last crawl</th>
                <th className="px-4 py-2 text-right font-medium">Module 1 workspaces</th>
              </tr>
            </thead>
            <tbody>
              {websitesQuery.data.map((website) => (
                <tr key={website.id} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <span className="font-medium">{website.name}</span>
                    <span className="block text-xs text-muted-foreground">{website.url}</span>
                  </td>
                  <td className="px-4 py-2">{website._count?.pages ?? 0}</td>
                  <td className="px-4 py-2">{website.lastCrawledAt ? new Date(website.lastCrawledAt).toLocaleString() : "Never"}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Link href={`/projects/${projectId}/websites/${website.id}/crawl`}>
                        <Button variant="outline" size="sm">Crawl Visualizer</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/indexability`}>
                        <Button variant="outline" size="sm">Indexability</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/technical`}>
                        <Button variant="outline" size="sm">Technical SEO</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/structured-data`}>
                        <Button variant="outline" size="sm">Structured Data</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/ecommerce`}>
                        <Button variant="outline" size="sm">E-commerce</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/saas`}>
                        <Button variant="outline" size="sm">SaaS SEO</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/aeo`}>
                        <Button variant="outline" size="sm">AEO Inspector</Button>
                      </Link>
                      <Link href={`/projects/${projectId}/websites/${website.id}/analytics`}>
                        <Button variant="outline" size="sm">Analytics</Button>
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
