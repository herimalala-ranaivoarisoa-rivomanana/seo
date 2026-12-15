import { createHmac, timingSafeEqual } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { BillingPlanInput, CheckoutPlanInput } from "@seo/validators";
import { PrismaService } from "../prisma/prisma.service.js";
import { BillingUsageService } from "./billing-usage.service.js";
import {
  createPaymentAdapter,
  stripePriceIdFor,
  type PaymentProviderAdapter,
} from "./payment-adapter.js";
import { PLAN_LIMITS, PLAN_ORDER, nextPlanTier, type PlanTier } from "./plans.js";

/**
 * Billing (Module 7): plan catalog, sandbox plan switching, Stripe
 * checkout/portal skeleton and webhook receiver. Without Stripe keys the
 * adapter reports explicit `unconfigured` mode and plan changes apply
 * immediately in sandbox (recorded as a `sandbox` Subscription row);
 * with Stripe configured, changes go through Checkout + webhook only.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly adapter: PaymentProviderAdapter;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BillingUsageService) private readonly usage: BillingUsageService,
  ) {
    this.adapter = createPaymentAdapter();
  }

  /** Plan catalog with limits and the organization's current plan. */
  async getPlans(organizationId: string, actorId: string) {
    const snapshot = await this.usage.getUsage(organizationId, actorId);
    return {
      currentPlan: snapshot.plan,
      nextPlan: snapshot.nextPlan,
      provider: this.adapter.id,
      billingConfigured: this.adapter.isConfigured(),
      plans: PLAN_ORDER.map((plan) => ({
        plan,
        limits: PLAN_LIMITS[plan],
        current: plan === snapshot.plan,
        purchasableViaStripe: Boolean(stripePriceIdFor(plan)),
      })),
    };
  }

  async getUsage(organizationId: string, actorId: string) {
    return this.usage.getUsage(organizationId, actorId);
  }

  /** Current subscription state (organization plan + latest Subscription row). */
  async getSubscription(organizationId: string, actorId: string) {
    const snapshot = await this.usage.getUsage(organizationId, actorId);
    const latest = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.subscription.findFirst({
        orderBy: { createdAt: "desc" },
        select: {
          id: true, status: true, stripePriceId: true,
          currentPeriodStart: true, currentPeriodEnd: true, cancelAtPeriodEnd: true,
        },
      }),
    );
    return {
      plan: snapshot.plan,
      provider: this.adapter.id,
      billingConfigured: this.adapter.isConfigured(),
      subscription: latest,
      mode: this.adapter.isConfigured() ? "stripe" : "sandbox-unconfigured",
    };
  }

  /** Starts a Stripe Checkout session (or explicit unconfigured response). */
  async createCheckout(organizationId: string, actorId: string, input: CheckoutPlanInput) {
    const priceId = stripePriceIdFor(input.plan);
    if (this.adapter.isConfigured() && !priceId) {
      return {
        mode: "unconfigured" as const,
        plan: input.plan,
        reason: `No Stripe price id configured for plan ${input.plan} (set STRIPE_PRICE_${input.plan}).`,
      };
    }
    if (!this.adapter.isConfigured()) {
      const result = await this.adapter.createCheckoutSession({
        organizationId, plan: input.plan, priceId: priceId ?? "",
        successUrl: "", cancelUrl: "",
      });
      return { ...result, plan: input.plan };
    }
    const origin = input.successUrl ?? "http://localhost:3000/settings/billing";
    const result = await this.adapter.createCheckoutSession({
      organizationId,
      plan: input.plan,
      priceId: priceId as string,
      successUrl: origin,
      cancelUrl: input.cancelUrl ?? origin,
    });
    return { ...result, plan: input.plan };
  }

  /** Opens the Stripe customer portal (or explicit unconfigured response). */
  async createPortal(organizationId: string, actorId: string, returnUrl?: string) {
    const customerId = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const org = await this.prisma.tenant.organization.findFirst({ select: { stripeCustomerId: true } });
      return org?.stripeCustomerId ?? null;
    });
    if (this.adapter.isConfigured() && !customerId) {
      return {
        mode: "unconfigured" as const,
        reason: "No Stripe customer is linked to this organization yet — complete a checkout first.",
      };
    }
    return this.adapter.createPortalSession(customerId ?? "", returnUrl ?? "http://localhost:3000/settings/billing");
  }

  /**
   * Sandbox plan switch: only when Stripe is NOT configured. With Stripe
   * configured this refuses (409) so plan changes flow through Checkout →
   * webhook, keeping a single source of truth.
   */
  async changePlanSandbox(organizationId: string, actorId: string, input: BillingPlanInput) {
    if (this.adapter.isConfigured()) {
      throw new ConflictException(
        "Stripe is configured: plan changes must go through POST /billing/checkout (the webhook activates the new plan).",
      );
    }
    const plan = input.plan as PlanTier;
    const periodEnd = new Date(Date.now() + 30 * 86_400_000);
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.organization.update({
        where: { id: organizationId },
        data: { plan: plan as never },
      });
      await this.prisma.tenant.subscription.upsert({
        where: { stripeSubscriptionId: `sandbox_${organizationId}` },
        create: {
          organizationId,
          stripeSubscriptionId: `sandbox_${organizationId}`,
          stripePriceId: `sandbox_${plan}`,
          status: "sandbox",
          currentPeriodStart: new Date(),
          currentPeriodEnd: periodEnd,
        },
        update: {
          stripePriceId: `sandbox_${plan}`,
          status: "sandbox",
          currentPeriodStart: new Date(),
          currentPeriodEnd: periodEnd,
        },
      });
    });
    this.logger.log({ organizationId, plan }, "sandbox plan changed");
    return { plan, mode: "sandbox-unconfigured" as const, nextPlan: nextPlanTier(plan) };
  }

  /**
   * Stripe webhook receiver (skeleton): verifies the v1 HMAC signature when
   * STRIPE_WEBHOOK_SECRET is set, then activates plans on
   * `checkout.session.completed` (metadata carries organizationId + plan).
   * Without the secret it fails explicitly (503) rather than trusting input.
   */
  async handleWebhook(rawBody: string, signatureHeader: string | undefined): Promise<{ received: boolean; ignored?: boolean }> {
    const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
    if (!secret) {
      throw new ServiceUnavailableException(
        "Stripe webhook secret is not configured (STRIPE_WEBHOOK_SECRET unset) — webhook rejected; billing is in sandbox mode.",
      );
    }
    if (!signatureHeader || !this.verifySignature(rawBody, signatureHeader, secret)) {
      throw new ServiceUnavailableException("Stripe webhook signature verification failed");
    }
    let event: { type?: string; data?: { object?: Record<string, unknown> } };
    try {
      event = JSON.parse(rawBody) as typeof event;
    } catch {
      return { received: true, ignored: true };
    }
    if (event.type !== "checkout.session.completed") {
      return { received: true, ignored: true };
    }
    const object = event.data?.object ?? {};
    const metadata = (object.metadata as Record<string, string> | undefined) ?? {};
    const organizationId = metadata.organizationId;
    const plan = metadata.plan as PlanTier | undefined;
    const customerId = typeof object.customer === "string" ? object.customer : undefined;
    const subscriptionId = typeof object.subscription === "string" ? object.subscription : undefined;
    if (!organizationId || !plan || !(plan in PLAN_LIMITS)) {
      return { received: true, ignored: true };
    }
    await this.prisma.withOrganization(organizationId, "stripe-webhook", async () => {
      await this.prisma.tenant.organization.update({
        where: { id: organizationId },
        data: {
          plan: plan as never,
          ...(customerId ? { stripeCustomerId: customerId } : {}),
          ...(subscriptionId ? { stripeSubscriptionId: subscriptionId } : {}),
        },
      });
      if (subscriptionId) {
        await this.prisma.tenant.subscription.upsert({
          where: { stripeSubscriptionId: subscriptionId },
          create: {
            organizationId,
            stripeSubscriptionId: subscriptionId,
            stripePriceId: stripePriceIdFor(plan) ?? `stripe_${plan}`,
            status: "active",
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
          },
          update: { status: "active", stripePriceId: stripePriceIdFor(plan) ?? `stripe_${plan}` },
        });
      }
    });
    this.logger.log({ organizationId, plan }, "stripe checkout completed: plan activated");
    return { received: true };
  }

  private verifySignature(rawBody: string, header: string, secret: string): boolean {
    const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=", 2)));
    const timestamp = parts["t"];
    const signature = parts["v1"];
    if (!timestamp || !signature) return false;
    const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
