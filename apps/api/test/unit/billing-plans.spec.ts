import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLAN_LIMITS,
  PLAN_ORDER,
  checkQuota,
  nextPlanTier,
  type QuotaResource,
} from "../../src/billing/plans.js";
import {
  UnconfiguredPaymentAdapter,
  createPaymentAdapter,
} from "../../src/billing/payment-adapter.js";
import {
  NoopEmailNotificationAdapter,
  WebhookEmailNotificationAdapter,
  createEmailAdapter,
} from "../../src/notifications/email-adapter.js";

describe("plan limits (Module 7)", () => {
  it("limits are monotonically non-decreasing across tiers for every resource", () => {
    const resources = Object.keys(PLAN_LIMITS.FREE) as QuotaResource[];
    for (const resource of resources) {
      for (let i = 1; i < PLAN_ORDER.length; i++) {
        const prev = PLAN_LIMITS[PLAN_ORDER[i - 1] as keyof typeof PLAN_LIMITS][resource];
        const next = PLAN_LIMITS[PLAN_ORDER[i] as keyof typeof PLAN_LIMITS][resource];
        expect(next).toBeGreaterThanOrEqual(prev);
      }
    }
  });

  it("FREE plan allows zero scheduled reports and one website", () => {
    expect(PLAN_LIMITS.FREE.scheduledReports).toBe(0);
    expect(PLAN_LIMITS.FREE.websites).toBe(1);
  });

  it("nextPlanTier walks the catalog and ends at null", () => {
    expect(nextPlanTier("FREE")).toBe("STARTER");
    expect(nextPlanTier("STARTER")).toBe("PROFESSIONAL");
    expect(nextPlanTier("PROFESSIONAL")).toBe("AGENCY");
    expect(nextPlanTier("AGENCY")).toBeNull();
  });

  it("checkQuota boundaries: below limit allowed, at limit blocked", () => {
    const free = PLAN_LIMITS.FREE;
    expect(checkQuota(free, "websites", 0)).toMatchObject({ allowed: true, current: 0, limit: 1, remaining: 1, percent: 0 });
    expect(checkQuota(free, "websites", 1)).toMatchObject({ allowed: false, remaining: 0, percent: 100 });
    expect(checkQuota(free, "scheduledReports", 0)).toMatchObject({ allowed: false, limit: 0, percent: 100 });
    expect(checkQuota(PLAN_LIMITS.PROFESSIONAL, "trackedKeywords", 1250)).toMatchObject({ allowed: true, percent: 50 });
  });
});

describe("payment adapter boundary", () => {
  const originalSecret = process.env.STRIPE_SECRET_KEY;
  afterEach(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalSecret;
    vi.unstubAllGlobals();
  });

  it("without STRIPE_SECRET_KEY the adapter is explicitly unconfigured (never fake success)", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const adapter = createPaymentAdapter();
    expect(adapter.isConfigured()).toBe(false);
    const result = await adapter.createCheckoutSession({
      organizationId: "org-1", plan: "STARTER", priceId: "", successUrl: "", cancelUrl: "",
    });
    expect(result.mode).toBe("unconfigured");
    expect(result.reason).toContain("STRIPE_SECRET_KEY");
    const portal = await adapter.createPortalSession("cus_1", "http://localhost:3000/settings/billing");
    expect(portal.mode).toBe("unconfigured");
  });

  it("UnconfiguredPaymentAdapter reports sandbox truthfully", async () => {
    const adapter = new UnconfiguredPaymentAdapter();
    expect(adapter.isConfigured()).toBe(false);
    expect((await adapter.createCheckoutSession({ organizationId: "o", plan: "FREE", priceId: "", successUrl: "", cancelUrl: "" })).mode).toBe("unconfigured");
  });
});

describe("email adapter boundary", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.EMAIL_WEBHOOK_URL;
  });

  it("default adapter is the explicit noop (in-app only)", async () => {
    delete process.env.EMAIL_WEBHOOK_URL;
    const adapter = createEmailAdapter();
    expect(adapter).toBeInstanceOf(NoopEmailNotificationAdapter);
    expect(adapter.isConfigured()).toBe(false);
    const result = await adapter.send({ to: "a@example.com", subject: "s", text: "t" });
    expect(result.delivered).toBe(false);
    expect(result.reason).toContain("not configured");
  });

  it("webhook adapter delivers when the relay returns 2xx and reports failures otherwise", async () => {
    const adapter = new WebhookEmailNotificationAdapter("http://relay.example.test/send", "secret-1");
    expect(adapter.isConfigured()).toBe(true);

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 202 })) as unknown as typeof fetch);
    await expect(adapter.send({ to: "a@example.com", subject: "s", text: "t" })).resolves.toMatchObject({ delivered: true });

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500 })) as unknown as typeof fetch);
    const failed = await adapter.send({ to: "a@example.com", subject: "s", text: "t" });
    expect(failed.delivered).toBe(false);
    expect(failed.reason).toContain("500");
  });
});
