"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  createReportSchedule,
  deleteReportSchedule,
  downloadReport,
  fetchReportSchedules,
  fetchWebsiteReports,
  fetchWebsites,
  generateWebsiteReport,
  patchReportSchedule,
} from "@/lib/api";

const FORMAT_OPTIONS = ["PDF", "CSV", "XLSX"] as const;

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function rangeForPreset(preset: string): { from: string; to: string } {
  const days = preset === "7" ? 7 : preset === "90" ? 90 : 28;
  const to = new Date();
  to.setUTCDate(to.getUTCDate() - 1);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: ymd(from), to: ymd(to) };
}

/**
 * Reports Center (Module 5): on-demand PDF/CSV/XLSX generation stored in
 * MinIO with presigned downloads, plus scheduled daily/weekly/monthly
 * reports driven by BullMQ repeatable jobs.
 */
export default function ReportsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [websiteId, setWebsiteId] = useState("");
  const [preset, setPreset] = useState("28");
  const [formats, setFormats] = useState<string[]>(["PDF", "CSV"]);
  const [scheduleName, setScheduleName] = useState("");
  const [frequency, setFrequency] = useState("WEEKLY");
  const [scheduleFormats, setScheduleFormats] = useState<string[]>(["PDF"]);

  const websitesQuery = useQuery({ queryKey: ["websites", projectId], queryFn: () => fetchWebsites(projectId) });
  const effectiveWebsiteId = websiteId || websitesQuery.data?.[0]?.id || "";
  const reportsQuery = useQuery({
    queryKey: ["website-reports", effectiveWebsiteId],
    queryFn: () => fetchWebsiteReports(effectiveWebsiteId),
    enabled: Boolean(effectiveWebsiteId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((r) => r.status === "PENDING" || r.status === "GENERATING") ? 3_000 : false;
    },
  });
  const schedulesQuery = useQuery({ queryKey: ["report-schedules", projectId], queryFn: () => fetchReportSchedules(projectId) });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["website-reports", effectiveWebsiteId] });
    await queryClient.invalidateQueries({ queryKey: ["report-schedules", projectId] });
  };

  const generateMutation = useMutation({
    mutationFn: () => {
      const range = rangeForPreset(preset);
      return generateWebsiteReport(effectiveWebsiteId, { ...range, formats });
    },
    onSuccess: async () => {
      setBanner("Report generation queued — files appear below with download buttons once ready.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Report generation failed to queue"),
  });

  const downloadMutation = useMutation({
    mutationFn: (reportId: string) => downloadReport(reportId),
    onSuccess: (result) => {
      window.open(result.url, "_blank", "noopener");
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Download failed"),
  });

  const createScheduleMutation = useMutation({
    mutationFn: () =>
      createReportSchedule(projectId, {
        name: scheduleName.trim(),
        websiteId: effectiveWebsiteId,
        frequency,
        formats: scheduleFormats,
        days: 28,
      }),
    onSuccess: async () => {
      setScheduleName("");
      setBanner("Schedule created — the report will run automatically on its cadence.");
      await invalidate();
    },
    onError: (e) => setBanner(e instanceof Error ? e.message : "Schedule creation failed"),
  });

  const toggleScheduleMutation = useMutation({
    mutationFn: (args: { id: string; isActive: boolean }) => patchReportSchedule(args.id, { isActive: args.isActive }),
    onSuccess: invalidate,
  });

  const deleteScheduleMutation = useMutation({
    mutationFn: (id: string) => deleteReportSchedule(id),
    onSuccess: invalidate,
  });

  function toggleFormat(list: string[], setter: (v: string[]) => void, format: string): void {
    setter(list.includes(format) ? list.filter((f) => f !== format) : [...list, format]);
  }

  return (
    <section className="space-y-6">
      <div>
        <Link href={`/projects/${projectId}`} className="text-sm text-muted-foreground hover:underline">
          ← Project overview
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Reports Center</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Generate SEO performance reports as PDF, CSV or XLSX (stored in MinIO with secure downloads), or schedule
          daily/weekly/monthly delivery runs.
        </p>
      </div>

      {banner ? (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {banner}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="font-medium">Generate report on demand</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="report-website" className="text-sm font-medium">Website</label>
              <select id="report-website" className={inputClasses} value={effectiveWebsiteId} onChange={(e) => setWebsiteId(e.target.value)}>
                {(websitesQuery.data ?? []).map((website) => (
                  <option key={website.id} value={website.id}>{website.name} — {website.url}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="report-preset" className="text-sm font-medium">Period</label>
              <select id="report-preset" className={inputClasses} value={preset} onChange={(e) => setPreset(e.target.value)}>
                <option value="7">Last 7 days</option>
                <option value="28">Last 28 days</option>
                <option value="90">Last 90 days</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            {FORMAT_OPTIONS.map((format) => (
              <label key={format} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={formats.includes(format)}
                  onChange={() => toggleFormat(formats, setFormats, format)}
                />
                {format}
              </label>
            ))}
          </div>
          <Button disabled={generateMutation.isPending || !effectiveWebsiteId || formats.length === 0} onClick={() => generateMutation.mutate()}>
            {generateMutation.isPending ? "Queuing…" : "Generate report"}
          </Button>
        </div>

        <div className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="font-medium">Schedule recurring report</h2>
          <div className="space-y-1">
            <label htmlFor="schedule-name" className="text-sm font-medium">Name</label>
            <Input id="schedule-name" placeholder="Weekly executive summary" value={scheduleName} onChange={(e) => setScheduleName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="schedule-frequency" className="text-sm font-medium">Frequency</label>
              <select id="schedule-frequency" className={inputClasses} value={frequency} onChange={(e) => setFrequency(e.target.value)}>
                <option value="DAILY">Daily</option>
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="schedule-website" className="text-sm font-medium">Website</label>
              <select id="schedule-website" className={inputClasses} value={effectiveWebsiteId} onChange={(e) => setWebsiteId(e.target.value)}>
                {(websitesQuery.data ?? []).map((website) => (
                  <option key={website.id} value={website.id}>{website.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            {FORMAT_OPTIONS.map((format) => (
              <label key={format} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={scheduleFormats.includes(format)}
                  onChange={() => toggleFormat(scheduleFormats, setScheduleFormats, format)}
                />
                {format}
              </label>
            ))}
          </div>
          <Button
            variant="outline"
            disabled={createScheduleMutation.isPending || !scheduleName.trim() || !effectiveWebsiteId || scheduleFormats.length === 0}
            onClick={() => createScheduleMutation.mutate()}
          >
            {createScheduleMutation.isPending ? "Scheduling…" : "Create schedule"}
          </Button>
        </div>
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Generated reports</h2>
        {reportsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading reports…</p>
        ) : (reportsQuery.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No reports yet for this website — generate one above.</p>
        ) : (
          <ul className="divide-y text-sm">
            {(reportsQuery.data?.items ?? []).map((report) => (
              <li key={report.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{report.name}</span>
                <Badge variant="outline">{report.format.join(", ")}</Badge>
                <Badge variant={report.status === "COMPLETED" ? "success" : report.status === "FAILED" ? "destructive" : "warning"}>
                  {report.status}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {report.generatedAt ? new Date(report.generatedAt).toLocaleString() : new Date(report.createdAt).toLocaleString()}
                </span>
                {report.status === "COMPLETED" ? (
                  <Button size="sm" className="ml-auto" disabled={downloadMutation.isPending} onClick={() => downloadMutation.mutate(report.id)}>
                    Download
                  </Button>
                ) : report.status === "FAILED" ? (
                  <span className="ml-auto max-w-md truncate text-xs text-destructive">{report.config.error ?? "Generation failed"}</span>
                ) : (
                  <span className="ml-auto text-xs text-muted-foreground">Generating…</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <h2 className="mb-2 font-medium">Schedules</h2>
        {schedulesQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading schedules…</p>
        ) : (schedulesQuery.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No schedules yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {(schedulesQuery.data ?? []).map((schedule) => (
              <li key={schedule.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{schedule.name}</span>
                <Badge variant="secondary">{schedule.frequency}</Badge>
                <Badge variant="outline">{schedule.formats.join(", ")}</Badge>
                <span className="text-xs text-muted-foreground">{schedule.website?.url ?? ""}</span>
                <span className="ml-auto flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={toggleScheduleMutation.isPending}
                    onClick={() => toggleScheduleMutation.mutate({ id: schedule.id, isActive: !schedule.isActive })}
                  >
                    {schedule.isActive ? "Pause" : "Resume"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={deleteScheduleMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete schedule “${schedule.name}”?`)) deleteScheduleMutation.mutate(schedule.id);
                    }}
                  >
                    Delete
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
