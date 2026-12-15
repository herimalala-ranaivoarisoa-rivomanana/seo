"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, inputClasses } from "@/components/ui/input";
import {
  fetchNotificationChannels,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/api";

/**
 * Notifications feed (Module 7): personal + organization-broadcast
 * notifications emitted on crawl/audit completion, anomalies, sync
 * failures and pending HITL approvals — with type/unread filters,
 * mark-read / mark-all-read, and the email channel status.
 */
export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [type, setType] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["notifications", type, unreadOnly],
    queryFn: () => fetchNotifications({ ...(type ? { type } : {}), ...(unreadOnly ? { unreadOnly: true } : {}) }),
  });
  const channelsQuery = useQuery({ queryKey: ["notification-channels"], queryFn: fetchNotificationChannels });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["notifications"] });
    await queryClient.invalidateQueries({ queryKey: ["notifications-unread"] });
  };

  const readMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: async () => { setError(null); await invalidate(); },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to mark as read"),
  });
  const readAllMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: async () => { setError(null); await invalidate(); },
    onError: (err) => setError(err instanceof Error ? err.message : "Failed to mark all as read"),
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Notifications</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Crawl and audit completions, anomaly alerts, integration sync failures and pending approvals land here.
          </p>
        </div>
        <Button variant="outline" disabled={readAllMutation.isPending} onClick={() => readAllMutation.mutate()}>
          Mark all read
        </Button>
      </header>

      <p className="text-xs text-muted-foreground">
        Email delivery: {channelsQuery.data?.email.configured ? (
          <span>configured via <code>{channelsQuery.data.email.provider}</code> webhook adapter</span>
        ) : (
          <span>not configured (in-app only) — set <code>EMAIL_WEBHOOK_URL</code> on the server to enable email copies</span>
        )}
      </p>

      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <Input
          className="w-64"
          placeholder="Filter by type (e.g. CRAWL_COMPLETED)…"
          value={type}
          onChange={(e) => setType(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
          />
          Unread only
        </label>
        <select className={`${inputClasses} w-52`} value={type} onChange={(e) => setType(e.target.value)} aria-label="Quick type filter">
          <option value="">All types</option>
          <option value="CRAWL_COMPLETED">Crawl completed</option>
          <option value="AUDIT_COMPLETED">Audit completed</option>
          <option value="WARNING">Anomaly alerts</option>
          <option value="INTEGRATION_SYNC_FAILED">Sync failures</option>
          <option value="WORKFLOW_APPROVAL_PENDING">Pending approvals</option>
        </select>
      </div>

      {listQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading notifications…</p> : null}

      <div className="space-y-2">
        {(listQuery.data?.items ?? []).map((notification) => (
          <article
            key={notification.id}
            className={`rounded-lg border p-3 ${notification.readAt ? "opacity-70" : "border-primary/40 bg-primary/5"}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{notification.title}</span>
              <Badge variant="outline">{notification.type}</Badge>
              {notification.readAt ? (
                <Badge variant="secondary">read</Badge>
              ) : (
                <Badge variant="default">unread</Badge>
              )}
              <span className="ml-auto text-xs text-muted-foreground">
                {new Date(notification.createdAt).toLocaleString()}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{notification.message}</p>
            {!notification.readAt ? (
              <Button className="mt-2" size="sm" variant="outline" disabled={readMutation.isPending} onClick={() => readMutation.mutate(notification.id)}>
                Mark read
              </Button>
            ) : null}
          </article>
        ))}
        {listQuery.data && listQuery.data.items.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            No notifications match these filters. New crawl, audit, anomaly, sync and approval events will appear here.
          </p>
        ) : null}
      </div>
    </div>
  );
}
