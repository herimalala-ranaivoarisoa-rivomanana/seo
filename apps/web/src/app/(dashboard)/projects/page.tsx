"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { createProjectSchema, type CreateProjectInput } from "@seo/validators";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import { createProject, fetchProjects, removeProject } from "@/lib/api";

/** Projects management: list + create + delete (TanStack Query). */
export default function ProjectsPage() {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);
  const projectsQuery = useQuery({ queryKey: ["projects"], queryFn: fetchProjects });

  const form = useForm<z.input<typeof createProjectSchema>, any, CreateProjectInput>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { type: "ECOMMERCE" },
  });

  const createMutation = useMutation({
    mutationFn: (values: CreateProjectInput) => createProject(values),
    onSuccess: async () => {
      form.reset({ name: "", description: "", type: "ECOMMERCE" });
      setServerError(null);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Create failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => removeProject(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Delete failed"),
  });

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Projects</h1>
        <p className="text-sm text-muted-foreground">
          A project groups the websites you monitor for one business. Every project is scoped to your active
          organization.
        </p>
      </div>

      {serverError ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      ) : null}

      <form
        className="grid gap-3 rounded-lg border bg-card p-4 shadow-sm sm:grid-cols-[2fr_1fr_auto]"
        onSubmit={(event) => void form.handleSubmit((values) => createMutation.mutate(values))(event)}
        noValidate
      >
        <div className="space-y-1">
          <label htmlFor="project-name" className="text-sm font-medium">Project name</label>
          <Input id="project-name" placeholder="e.g. Acme Store (EU)" {...form.register("name")} />
          {form.formState.errors.name ? (
            <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
          ) : null}
        </div>
        <div className="space-y-1">
          <label htmlFor="project-type" className="text-sm font-medium">Type</label>
          <select id="project-type" className={inputClasses} {...form.register("type")}>
            <option value="ECOMMERCE">E-commerce</option>
            <option value="SAAS">SaaS</option>
            <option value="CONTENT">Content</option>
            <option value="LOCAL">Local</option>
          </select>
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Creating…" : "Create project"}
          </Button>
        </div>
      </form>

      {projectsQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading projects…</p>
      ) : projectsQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {projectsQuery.error instanceof Error ? projectsQuery.error.message : "Failed to load projects"}
        </p>
      ) : projectsQuery.data.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No projects yet. Create your first project above to add websites and start crawling.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Websites</th>
                <th className="px-4 py-2 font-medium">Crawl sessions</th>
                <th className="px-4 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {projectsQuery.data.map((project) => (
                <tr key={project.id} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <Link href={`/projects/${project.id}`} className="font-medium text-primary hover:underline">
                      {project.name}
                    </Link>
                    {project.description ? (
                      <span className="block text-xs text-muted-foreground">{project.description}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2">
                    <Badge variant="secondary">{project.type}</Badge>
                  </td>
                  <td className="px-4 py-2">{project._count?.websites ?? 0}</td>
                  <td className="px-4 py-2">{project._count?.crawlSessions ?? 0}</td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={deleteMutation.isPending}
                      onClick={() => {
                        if (window.confirm(`Delete project “${project.name}”? This cannot be undone.`)) {
                          deleteMutation.mutate(project.id);
                        }
                      }}
                    >
                      Delete
                    </Button>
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
