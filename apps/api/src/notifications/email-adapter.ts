/** Pluggable email notification transport (Module 7).
 * Default is the explicit Noop adapter (session/in-app only). When
 * `EMAIL_WEBHOOK_URL` is configured, messages are POSTed to that webhook
 * (any ESP/relay can sit behind it) — no provider SDK is required. */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailDispatchResult {
  delivered: boolean;
  reason?: string;
}

export interface EmailNotificationAdapter {
  readonly id: string;
  isConfigured(): boolean;
  send(message: EmailMessage): Promise<EmailDispatchResult>;
}

/** Explicit unconfigured state: in-app notifications only, email is skipped. */
export class NoopEmailNotificationAdapter implements EmailNotificationAdapter {
  readonly id = "noop-unconfigured";

  isConfigured(): boolean {
    return false;
  }

  async send(): Promise<EmailDispatchResult> {
    return { delivered: false, reason: "Email transport is not configured (EMAIL_WEBHOOK_URL unset) — in-app notification only." };
  }
}

/** Webhook transport: POSTs {to, subject, text} to the configured relay URL. */
export class WebhookEmailNotificationAdapter implements EmailNotificationAdapter {
  readonly id = "webhook";

  constructor(
    private readonly url: string,
    private readonly secret?: string,
  ) {}

  isConfigured(): boolean {
    return this.url.length > 0;
  }

  async send(message: EmailMessage): Promise<EmailDispatchResult> {
    try {
      const response = await fetch(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.secret ? { "x-email-secret": this.secret } : {}),
        },
        body: JSON.stringify(message),
      });
      return response.ok
        ? { delivered: true }
        : { delivered: false, reason: `Email webhook responded HTTP ${response.status}` };
    } catch (error) {
      return { delivered: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
}

/** Adapter factory (environment-driven). */
export function createEmailAdapter(): EmailNotificationAdapter {
  const url = process.env.EMAIL_WEBHOOK_URL ?? "";
  return url
    ? new WebhookEmailNotificationAdapter(url, process.env.EMAIL_WEBHOOK_SECRET || undefined)
    : new NoopEmailNotificationAdapter();
}
