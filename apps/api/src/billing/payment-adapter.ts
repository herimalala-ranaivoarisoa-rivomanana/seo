/** Extensible payment provider adapter (Module 7).
 * Stripe is implemented against the real API (fetch, form-encoded);
 * without `STRIPE_SECRET_KEY` the explicit unconfigured adapter is used and
 * billing runs in sandbox mode (plan changes apply immediately via the
 * admin endpoint). No dummy success is ever returned. */

export interface CheckoutSessionRequest {
  organizationId: string;
  plan: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSessionResult {
  mode: "stripe" | "unconfigured";
  url?: string;
  sessionId?: string;
  reason?: string;
}

export interface PortalSessionResult {
  mode: "stripe" | "unconfigured";
  url?: string;
  reason?: string;
}

export interface PaymentProviderAdapter {
  readonly id: string;
  isConfigured(): boolean;
  createCheckoutSession(request: CheckoutSessionRequest): Promise<CheckoutSessionResult>;
  createPortalSession(customerId: string, returnUrl: string): Promise<PortalSessionResult>;
}

/** Explicit unconfigured state: billing actions report sandbox mode truthfully. */
export class UnconfiguredPaymentAdapter implements PaymentProviderAdapter {
  readonly id = "unconfigured";

  isConfigured(): boolean {
    return false;
  }

  async createCheckoutSession(): Promise<CheckoutSessionResult> {
    return {
      mode: "unconfigured",
      reason: "Stripe is not configured (STRIPE_SECRET_KEY unset) — billing is in sandbox mode; an OWNER/ADMIN can switch plans via PATCH /billing/plan.",
    };
  }

  async createPortalSession(): Promise<PortalSessionResult> {
    return {
      mode: "unconfigured",
      reason: "Stripe is not configured (STRIPE_SECRET_KEY unset) — there is no customer portal in sandbox mode.",
    };
  }
}

/** Stripe adapter (Checkout Sessions + Customer Portal over the REST API). */
export class StripePaymentAdapter implements PaymentProviderAdapter {
  readonly id = "stripe";

  constructor(private readonly secretKey: string) {}

  isConfigured(): boolean {
    return this.secretKey.length > 0;
  }

  private async postForm(path: string, fields: Record<string, string>): Promise<Record<string, unknown>> {
    const body = new URLSearchParams(fields);
    const response = await fetch(`https://api.stripe.com${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
    const payload = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      const message =
        (payload.error as { message?: string } | undefined)?.message ?? `Stripe API error (HTTP ${response.status})`;
      throw new Error(message);
    }
    return payload;
  }

  async createCheckoutSession(request: CheckoutSessionRequest): Promise<CheckoutSessionResult> {
    const session = await this.postForm("/v1/checkout/sessions", {
      mode: "subscription",
      "line_items[0][price]": request.priceId,
      "line_items[0][quantity]": "1",
      success_url: request.successUrl,
      cancel_url: request.cancelUrl,
      "metadata[organizationId]": request.organizationId,
      "metadata[plan]": request.plan,
      client_reference_id: request.organizationId,
    });
    return {
      mode: "stripe",
      sessionId: session.id as string,
      ...(typeof session.url === "string" ? { url: session.url } : {}),
    };
  }

  async createPortalSession(customerId: string, returnUrl: string): Promise<PortalSessionResult> {
    const session = await this.postForm("/v1/billing_portal/sessions", {
      customer: customerId,
      return_url: returnUrl,
    });
    return {
      mode: "stripe",
      ...(typeof session.url === "string" ? { url: session.url } : {}),
    };
  }
}

/** Price ids per plan from the environment (empty = plan not purchasable via Stripe yet). */
export function stripePriceIdFor(plan: string): string | undefined {
  const byPlan: Record<string, string | undefined> = {
    STARTER: process.env.STRIPE_PRICE_STARTER,
    PROFESSIONAL: process.env.STRIPE_PRICE_PROFESSIONAL,
    AGENCY: process.env.STRIPE_PRICE_AGENCY,
  };
  return byPlan[plan];
}

/** Adapter factory: Stripe when a secret key is configured, else unconfigured. */
export function createPaymentAdapter(): PaymentProviderAdapter {
  const secret = process.env.STRIPE_SECRET_KEY ?? "";
  return secret ? new StripePaymentAdapter(secret) : new UnconfiguredPaymentAdapter();
}
