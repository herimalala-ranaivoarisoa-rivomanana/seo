"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  billingChangePlan,
  billingCheckout,
  fetchBillingPlans,
  fetchBillingSubscription,
  fetchBillingUsage,
} from "@/lib/api";

const RESOURCE_LABELS: Record<string, string> = {
  websites: "Websites",
  crawledPages: "Crawled pages / month",
  trackedKeywords: "Tracked keywords",
  aiRuns: "AI agent + GEO runs / month",
  workflowExecutions: "Workflow executions / month",
  members: "Team members",
  scheduledReports: "Scheduled reports",
};

/**
 * Settings → Billing & Quotas (Module 7): plan tiers with configurable
 * limits, real-time usage bars, current subscription state, and plan
 * switching — via Stripe Checkout when configured, or explicit sandbox
 * mode (never a fake success) otherwise.
 */
export default function BillingSettingsPage() {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const plansQuery = useQuery({ queryKey: ["billing-plans"], queryFn: fetchBillingPlans });
  const usageQuery = useQuery({ queryKey: ["billing-usage"], queryFn: fetchBillingUsage });
  const subscriptionQuery = useQuery({ queryKey: ["billing-subscription"], queryFn: fetchBillingSubscription });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["billing-plans"] });
    await queryClient.invalidateQueries({ queryKey: ["billing-usage"] });
    await queryClient.invalidateQueries({ queryKey: ["billing-subscription"] });
    await queryClient.invalidateQueries({ queryKey: ["executive-dashboard"] });
  };

  const checkoutMutation = useMutation({
    mutationFn: (plan: string) => billingCheckout(plan),
    onSuccess: async (res) => {
      setError(null);
      if (res.mode === "stripe" && res.url) {
        setBanner("Redirecting to Stripe Checkout…");
        window.location.href = res.url;
        return;
      }
      setBanner(`Billing is in ${res.mode} mode — ${res.reason ?? "checkout unavailable."} No charge was made.`);
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Checkout failed"),
  });

  const changePlanMutation = useMutation({
    mutationFn: (plan: string) => billingChangePlan(plan),
    onSuccess: async (res) => {
      setError(null);
      setBanner(`Plan switched to ${res.plan} (sandbox mode, mode=${res.mode}). Quotas update immediately.`);
      await invalidate();
    },
    onError: (err) => setError(err instanceof Error ? err.message : "Plan change failed (requires billing:manage)"),
  });

  const busy = checkoutMutation.isPending || changePlanMutation.isPending;
  const usage = usageQuery.data;

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Settings — Billing &amp; Quotas</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Plan limits are enforced server-side on every gated action (HTTP 402 with upgrade guidance when reached).
          {subscriptionQuery.data ? (
            <> Current mode: <strong>{subscriptionQuery.data.mode}</strong> ({subscriptionQuery.data.provider}) </>
          ) : null}
        </p>
      </header>

      {banner ? <p className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{banner}</p> : null}
      {error ? <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p> : null}

      <section className="rounded-lg border p-4">
        <h2 className="font-medium">Current usage {usage ? <span className="text-sm text-muted-foreground">(period from {new Date(usage.periodStart).toLocaleDateString()})</span> : null}</h2>
        {usageQuery.isLoading ? <div className="mt-3 h-32 animate-pulse rounded bg-muted" aria-busy="true" /> : null}
        {usage ? (
          <div className="mt-3 space-y-3">
            {Object.entries(usage.usage).map(([resource, entry]) => (
              <div key={resource}>
                <div className="flex items-baseline justify-between text-sm">
                  <span>{RESOURCE_LABELS[resource] ?? resource}{entry.monthly ? " (monthly)" : ""}</span>
                  <span className="text-muted-foreground">
                    {entry.current} / {entry.limit} · {entry.percent}%
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded bg-muted">
                  <div
                    className={`h-full ${entry.percent >= 100 ? "bg-red-600" : entry.percent >= 80 ? "bg-amber-500" : "bg-emerald-600"}`}
                    style={{ width: `${Math.min(entry.percent, 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {usageQuery.error ? (
          <p className="mt-2 text-sm text-red-700">Failed to load usage ({usageQuery.error instanceof Error ? usageQuery.error.message : "request failed"}).</p>
        ) : null}
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        {(plansQuery.data?.plans ?? []).map((planInfo) => (
          <article key={planInfo.plan} className={`rounded-lg border p-4 ${planInfo.current ? "border-primary bg-primary/5" : ""}`}>
            <div className="flex items-center gap-2">
              <h3 className="font-semibold">{planInfo.plan}</h3>
              {planInfo.current ? <Badge>current plan</Badge> : null}
              {planInfo.purchasableViaStripe ? <Badge variant="secondary">Stripe</Badge> : null}
            </div>
            <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
              {Object.entries(planInfo.limits).map(([resource, limit]) => (
                <li key={resource} className="flex justify-between">
                  <span>{RESOURCE_LABELS[resource] ?? resource}</span>
                  <span className="font-medium text-foreground">{limit}</span>
                </li>
              ))}
            </ul>
            {!planInfo.current ? (
              <div className="mt-3 flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => checkoutMutation.mutate(planInfo.plan)}>
                  {planInfo.purchasableViaStripe ? "Checkout with Stripe" : "Checkout"}
                </Button>
                {plansQuery.data && !plansQuery.data.billingConfigured ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => changePlanMutation.mutate(planInfo.plan)}>
                    Switch (sandbox)
                  </Button>
                ) : null}
              </div>
            ) : null}
          </article>
        ))}
      </section>
      {plansQuery.data && !plansQuery.data.billingConfigured ? (
        <p className="text-xs text-muted-foreground">
          Stripe is not configured on this server (sandbox mode): “Switch (sandbox)” applies the plan immediately and
          records a sandbox subscription. Set <code>STRIPE_SECRET_KEY</code> + price ids to enable real checkout.
        </p>
      ) : null}
    </div>
  );
}
