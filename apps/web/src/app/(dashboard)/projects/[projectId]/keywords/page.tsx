"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import {
  createKeywordSchema,
  type CreateKeywordInput,
} from "@seo/validators";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  addKeywordToGroup,
  classifyIntent,
  createKeyword,
  createKeywordGroup,
  createKeywordTarget,
  fetchKeywords,
  fetchKeywordGroups,
  fetchProjectPages,
  removeKeyword,
  removeKeywordGroup,
  removeKeywordTarget,
  type IntentClassification,
  type KeywordGroupRecord,
  type KeywordRecord,
  type SearchIntentValue,
  type WebsitePageRecord,
} from "@/lib/api";

const INTENT_OPTIONS: Array<{ value: SearchIntentValue; label: string; badgeClass: string }> = [
  { value: "INFORMATIONAL", label: "Informational", badgeClass: "bg-sky-600 text-white" },
  { value: "NAVIGATIONAL", label: "Navigational", badgeClass: "bg-violet-600 text-white" },
  { value: "COMMERCIAL", label: "Commercial", badgeClass: "bg-amber-500 text-white" },
  { value: "TRANSACTIONAL", label: "Transactional", badgeClass: "bg-emerald-600 text-white" },
];

function intentLabel(intent: SearchIntentValue): string {
  return INTENT_OPTIONS.find((o) => o.value === intent)?.label ?? intent;
}

function intentBadgeClass(intent: SearchIntentValue): string {
  return INTENT_OPTIONS.find((o) => o.value === intent)?.badgeClass ?? "";
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** One keyword row with expandable group assignment + page targeting. */
function KeywordRow({
  keyword,
  projectId,
  groups,
  pages,
}: {
  keyword: KeywordRecord;
  projectId: string;
  groups: KeywordGroupRecord[];
  pages: WebsitePageRecord[];
}) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [selectedPageId, setSelectedPageId] = useState("");
  const [targetRole, setTargetRole] = useState<"PRIMARY" | "SECONDARY">("PRIMARY");

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["keywords", projectId] });
    await queryClient.invalidateQueries({ queryKey: ["keyword-groups", projectId] });
  };

  const deleteMutation = useMutation({ mutationFn: () => removeKeyword(keyword.id), onSuccess: invalidate });
  const addToGroupMutation = useMutation({
    mutationFn: () => addKeywordToGroup(selectedGroupId, keyword.id),
    onSuccess: invalidate,
  });
  const addTargetMutation = useMutation({
    mutationFn: () => createKeywordTarget(keyword.id, { pageId: selectedPageId, role: targetRole }),
    onSuccess: invalidate,
  });
  const removeTargetMutation = useMutation({
    mutationFn: (targetId: string) => removeKeywordTarget(keyword.id, targetId),
    onSuccess: invalidate,
  });

  const assignedGroupIds = new Set(keyword.groups.map((g) => g.group.id));
  const availableGroups = groups.filter((g) => !assignedGroupIds.has(g.id));

  return (
    <>
      <tr className="border-b last:border-0">
        <td className="px-4 py-2">
          <button type="button" onClick={() => setExpanded((v) => !v)} className="font-medium hover:underline">
            {keyword.term}
          </button>
          <span className="block text-xs text-muted-foreground">
            {keyword.language}/{keyword.country}
            {keyword.tags.length > 0 ? ` · ${keyword.tags.join(", ")}` : ""}
          </span>
        </td>
        <td className="px-4 py-2">
          <Badge className={intentBadgeClass(keyword.intent)}>{intentLabel(keyword.intent)}</Badge>
        </td>
        <td className="px-4 py-2">{keyword.volume ?? "—"}</td>
        <td className="px-4 py-2">{keyword.difficulty ?? "—"}</td>
        <td className="px-4 py-2">{keyword.cpc !== null ? `$${keyword.cpc.toFixed(2)}` : "—"}</td>
        <td className="px-4 py-2">
          <div className="flex flex-wrap gap-1">
            {keyword.groups.length === 0 ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              keyword.groups.map((g) => (
                <Badge key={g.group.id} variant="outline" style={g.group.color ? { borderColor: g.group.color } : undefined}>
                  {g.group.name}
                </Badge>
              ))
            )}
          </div>
        </td>
        <td className="px-4 py-2">
          {keyword.targets.length === 0 ? (
            <span className="text-muted-foreground">Unmapped</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {keyword.targets.map((target) => (
                <Badge key={target.id} variant={target.role === "PRIMARY" ? "default" : "secondary"}>
                  {target.role === "PRIMARY" ? "★ " : ""}
                  {pathOf(target.page.url)}
                </Badge>
              ))}
            </div>
          )}
        </td>
        <td className="px-4 py-2 text-right">
          <Button
            variant="ghost"
            size="sm"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (window.confirm(`Delete keyword “${keyword.term}”?`)) deleteMutation.mutate();
            }}
          >
            Delete
          </Button>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b bg-muted/30 last:border-0">
          <td colSpan={8} className="px-4 py-3">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Thematic groups</h3>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Group to add keyword to"
                    className={inputClasses}
                    value={selectedGroupId}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                  >
                    <option value="">Select a group…</option>
                    {availableGroups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!selectedGroupId || addToGroupMutation.isPending}
                    onClick={() => addToGroupMutation.mutate()}
                  >
                    Add to group
                  </Button>
                </div>
                {addToGroupMutation.isError ? (
                  <p className="text-xs text-destructive">
                    {addToGroupMutation.error instanceof Error ? addToGroupMutation.error.message : "Failed to assign group"}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Target page mapping</h3>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Target page"
                    className={inputClasses}
                    value={selectedPageId}
                    onChange={(e) => setSelectedPageId(e.target.value)}
                  >
                    <option value="">Select a discovered page…</option>
                    {pages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.website?.name ?? "Website"} — {pathOf(page.url)}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Target role"
                    className={inputClasses}
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value as "PRIMARY" | "SECONDARY")}
                  >
                    <option value="PRIMARY">Primary</option>
                    <option value="SECONDARY">Secondary</option>
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!selectedPageId || addTargetMutation.isPending}
                    onClick={() => addTargetMutation.mutate()}
                  >
                    Map page
                  </Button>
                </div>
                {pages.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No discovered pages yet — crawl a website first (crawler lands in Phase 3), then map keywords here.
                  </p>
                ) : null}
                {addTargetMutation.isError ? (
                  <p className="text-xs text-destructive">
                    {addTargetMutation.error instanceof Error ? addTargetMutation.error.message : "Failed to map page"}
                  </p>
                ) : null}
                <ul className="space-y-1 text-sm">
                  {keyword.targets.map((target) => (
                    <li key={target.id} className="flex items-center gap-2">
                      <Badge variant={target.role === "PRIMARY" ? "default" : "secondary"}>{target.role}</Badge>
                      <span className="font-mono text-xs">{pathOf(target.page.url)}</span>
                      <Button variant="ghost" size="sm" onClick={() => removeTargetMutation.mutate(target.id)}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * Keyword Research Manager (Module 1): keyword CRUD with automatic intent
 * classification, thematic groups, and primary/secondary mapping to
 * discovered target pages.
 */
export default function KeywordResearchPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [intentFilter, setIntentFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [intentSelection, setIntentSelection] = useState<string>("");
  const [classification, setClassification] = useState<IntentClassification | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupColor, setGroupColor] = useState("#2563eb");
  const [serverError, setServerError] = useState<string | null>(null);

  const keywordsQuery = useQuery({
    queryKey: ["keywords", projectId, intentFilter, groupFilter, search],
    queryFn: () =>
      fetchKeywords(projectId, {
        ...(intentFilter ? { intent: intentFilter } : {}),
        ...(groupFilter ? { groupId: groupFilter } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      }),
  });
  const groupsQuery = useQuery({ queryKey: ["keyword-groups", projectId], queryFn: () => fetchKeywordGroups(projectId) });
  const pagesQuery = useQuery({ queryKey: ["project-pages", projectId], queryFn: () => fetchProjectPages(projectId, 500) });

  const form = useForm<z.input<typeof createKeywordSchema>, any, CreateKeywordInput>({
    resolver: zodResolver(createKeywordSchema),
    defaultValues: { language: "en", country: "US", tags: [] },
  });

  const invalidateKeywords = async () => {
    await queryClient.invalidateQueries({ queryKey: ["keywords", projectId] });
  };

  const classifyMutation = useMutation({
    mutationFn: (term: string) => classifyIntent(projectId, term),
    onSuccess: (result) => {
      setClassification(result);
      setIntentSelection(result.intent);
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Classification failed"),
  });

  const createMutation = useMutation({
    mutationFn: (values: CreateKeywordInput) =>
      createKeyword(projectId, {
        ...values,
        ...(intentSelection ? { intent: intentSelection as SearchIntentValue } : {}),
      }),
    onSuccess: async () => {
      form.reset({ term: "", language: "en", country: "US", tags: [] });
      setIntentSelection("");
      setClassification(null);
      setServerError(null);
      await invalidateKeywords();
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Create failed"),
  });

  const createGroupMutation = useMutation({
    mutationFn: () => createKeywordGroup(projectId, { name: groupName.trim(), color: groupColor }),
    onSuccess: async () => {
      setGroupName("");
      await queryClient.invalidateQueries({ queryKey: ["keyword-groups", projectId] });
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Group creation failed"),
  });

  const deleteGroupMutation = useMutation({
    mutationFn: (groupId: string) => removeKeywordGroup(groupId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["keyword-groups", projectId] });
      await invalidateKeywords();
    },
    onError: (error) => setServerError(error instanceof Error ? error.message : "Group deletion failed"),
  });

  const keywords = keywordsQuery.data?.items ?? [];
  const groups = groupsQuery.data ?? [];
  const pages = pagesQuery.data ?? [];

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Keyword Research</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Track keywords per project, classify intent, group them thematically, and map each keyword to the page
          it should rank for (primary ★ or secondary).
        </p>
      </div>

      {serverError ? (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <form
          className="space-y-3 rounded-lg border bg-card p-4 shadow-sm"
          onSubmit={(event) => void form.handleSubmit((values) => createMutation.mutate(values))(event)}
          noValidate
        >
          <h2 className="font-medium">Add keyword</h2>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
            <div className="space-y-1">
              <label htmlFor="kw-term" className="text-sm font-medium">Keyword</label>
              <Input id="kw-term" placeholder="e.g. best seo tools" {...form.register("term")} />
              {form.formState.errors.term ? (
                <p className="text-xs text-destructive">{form.formState.errors.term.message}</p>
              ) : null}
            </div>
            <div className="space-y-1">
              <label htmlFor="kw-intent" className="text-sm font-medium">Intent</label>
              <select id="kw-intent" className={inputClasses} value={intentSelection} onChange={(e) => setIntentSelection(e.target.value)}>
                <option value="">Auto-classify on save</option>
                {INTENT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={classifyMutation.isPending}
                onClick={() => {
                  const term = form.getValues("term")?.trim();
                  if (term) classifyMutation.mutate(term);
                }}
              >
                {classifyMutation.isPending ? "Classifying…" : "Suggest intent"}
              </Button>
            </div>
          </div>
          {classification ? (
            <p className="rounded-md bg-muted px-3 py-2 text-sm">
              <Badge className={intentBadgeClass(classification.intent)}>{intentLabel(classification.intent)}</Badge>{" "}
              <span className="text-muted-foreground">confidence {Math.round(classification.confidence * 100)}%</span> —{" "}
              {classification.rationale}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="kw-volume" className="text-sm font-medium">Monthly volume</label>
              <Input id="kw-volume" type="number" min={0} {...form.register("volume", { setValueAs: (v: string) => (v === "" ? undefined : Number(v)) })} />
            </div>
            <div className="space-y-1">
              <label htmlFor="kw-difficulty" className="text-sm font-medium">Difficulty (0–100)</label>
              <Input id="kw-difficulty" type="number" min={0} max={100} {...form.register("difficulty", { setValueAs: (v: string) => (v === "" ? undefined : Number(v)) })} />
            </div>
            <div className="space-y-1">
              <label htmlFor="kw-cpc" className="text-sm font-medium">CPC ($)</label>
              <Input id="kw-cpc" type="number" min={0} step="0.01" {...form.register("cpc", { setValueAs: (v: string) => (v === "" ? undefined : Number(v)) })} />
            </div>
          </div>
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Adding…" : "Add keyword"}
          </Button>
        </form>

        <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="font-medium">Thematic groups</h2>
          <div className="flex gap-2">
            <Input placeholder="Group name (e.g. Bottom of funnel)" value={groupName} onChange={(e) => setGroupName(e.target.value)} />
            <Input
              type="color"
              aria-label="Group color"
              className="w-14 px-1"
              value={groupColor}
              onChange={(e) => setGroupColor(e.target.value)}
            />
            <Button
              variant="outline"
              disabled={!groupName.trim() || createGroupMutation.isPending}
              onClick={() => createGroupMutation.mutate()}
            >
              Create
            </Button>
          </div>
          <ul className="space-y-1 text-sm">
            {groups.map((group) => (
              <li key={group.id} className="flex items-center gap-2">
                <span
                  className="h-3 w-3 rounded-full border"
                  style={{ backgroundColor: group.color ?? "transparent" }}
                />
                <button
                  type="button"
                  className={groupFilter === group.id ? "font-semibold underline" : "hover:underline"}
                  onClick={() => setGroupFilter(groupFilter === group.id ? "" : group.id)}
                >
                  {group.name}
                </button>
                <span className="text-xs text-muted-foreground">({group._count?.keywords ?? 0})</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  onClick={() => {
                    if (window.confirm(`Delete group “${group.name}”? Keywords themselves are kept.`)) {
                      deleteGroupMutation.mutate(group.id);
                    }
                  }}
                >
                  Delete
                </Button>
              </li>
            ))}
            {groups.length === 0 ? <li className="text-muted-foreground">No groups yet.</li> : null}
          </ul>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="min-w-52 flex-1">
          <label htmlFor="kw-search" className="sr-only">Search keywords</label>
          <Input id="kw-search" placeholder="Search keywords…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select aria-label="Filter by intent" className={inputClasses} value={intentFilter} onChange={(e) => setIntentFilter(e.target.value)}>
          <option value="">All intents</option>
          {INTENT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select aria-label="Filter by group" className={inputClasses} value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)}>
          <option value="">All groups</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
      </div>

      {keywordsQuery.isPending ? (
        <p className="text-sm text-muted-foreground">Loading keywords…</p>
      ) : keywordsQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {keywordsQuery.error instanceof Error ? keywordsQuery.error.message : "Failed to load keywords"}
        </p>
      ) : keywords.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No keywords match. Add your first keyword above — intent will be auto-classified when left blank.
          Click a keyword term to assign groups and map it to a target page.
        </p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Keyword</th>
                <th className="px-4 py-2 font-medium">Intent</th>
                <th className="px-4 py-2 font-medium">Volume</th>
                <th className="px-4 py-2 font-medium">Difficulty</th>
                <th className="px-4 py-2 font-medium">CPC</th>
                <th className="px-4 py-2 font-medium">Groups</th>
                <th className="px-4 py-2 font-medium">Target page</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {keywords.map((keyword) => (
                <KeywordRow key={keyword.id} keyword={keyword} projectId={projectId} groups={groups} pages={pages} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
