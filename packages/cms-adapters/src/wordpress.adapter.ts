import {
  decodeHtmlEntities,
  defaultFetchFn,
  defaultSleep,
  parseJsonResponse,
  stripHtml,
  type CatalogItemData,
  type CmsAdapter,
  type CmsFetchFn,
  type HealthCheckResult,
  type SeoMetadataFields,
  type SleepFn,
  RateLimitedError,
} from "./types.js";

export interface WordPressAdapterConfig {
  /** WordPress site base URL, e.g. https://example.com */
  siteUrl: string;
  username: string;
  /** Application Password (requires HTTPS in production WordPress). */
  applicationPassword: string;
  fetchFn?: CmsFetchFn;
  sleepFn?: SleepFn;
  maxRetries?: number;
}

interface WpRendered {
  rendered?: string;
}

interface WpPost {
  id: number;
  title?: WpRendered;
  excerpt?: WpRendered;
  content?: WpRendered;
  link?: string;
  slug?: string;
  status?: string;
  yoast_head_json?: { title?: string; description?: string };
  meta?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * WordPress REST adapter (Application Passwords, Basic auth).
 * - Lists posts/pages via `/wp-json/wp/v2/*` following `X-WP-TotalPages`.
 * - SEO metadata writes set Yoast (`_yoast_wpseo_*`) and Rank Math
 *   (`rank_math_*`) meta keys — both are written so either plugin picks
 *   the values up; sites without those plugins simply ignore unknown meta.
 * - HTTP 429 retries once per attempt budget with Retry-After backoff.
 */
export class WordPressAdapter implements CmsAdapter {
  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly fetchFn: CmsFetchFn;
  private readonly sleepFn: SleepFn;
  private readonly maxRetries: number;

  constructor(private readonly config: WordPressAdapterConfig) {
    this.baseUrl = config.siteUrl.replace(/\/$/, "");
    this.authorization = `Basic ${Buffer.from(`${config.username}:${config.applicationPassword}`).toString("base64")}`;
    this.fetchFn = config.fetchFn ?? defaultFetchFn;
    this.sleepFn = config.sleepFn ?? defaultSleep;
    this.maxRetries = config.maxRetries ?? 2;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
    let lastRateLimit: RateLimitedError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: {
          authorization: this.authorization,
          "content-type": "application/json",
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      try {
        return await parseJsonResponse(response, "WordPress");
      } catch (error) {
        if (error instanceof RateLimitedError) {
          lastRateLimit = error;
          if (attempt < this.maxRetries) {
            await this.sleepFn(Math.min(error.retryAfterMs ?? 1_000, 30_000));
            continue;
          }
        }
        throw error;
      }
    }
    throw lastRateLimit ?? new Error("WordPress request failed");
  }

  /** Raw request returning headers too (pagination via X-WP-TotalPages). */
  private async requestWithHeaders(
    path: string,
  ): Promise<{ data: unknown; totalPages: number }> {
    let lastRateLimit: RateLimitedError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        headers: { authorization: this.authorization, "content-type": "application/json" },
      });
      if (response.status === 429) {
        try {
          await parseJsonResponse(response, "WordPress");
        } catch (error) {
          if (error instanceof RateLimitedError) {
            lastRateLimit = error;
            if (attempt < this.maxRetries) {
              await this.sleepFn(Math.min(error.retryAfterMs ?? 1_000, 30_000));
              continue;
            }
          }
          throw error;
        }
      }
      const data = await parseJsonResponse(response, "WordPress");
      const totalPages = Number.parseInt(response.headers.get("x-wp-totalpages") ?? "1", 10);
      return { data, totalPages: Number.isFinite(totalPages) && totalPages > 0 ? totalPages : 1 };
    }
    throw lastRateLimit ?? new Error("WordPress request failed");
  }

  async healthCheck(): Promise<HealthCheckResult> {
    try {
      const data = (await this.request("/wp-json/wp/v2/users/me")) as { name?: string; slug?: string };
      return { ok: true, detail: data.name ?? data.slug ?? "WordPress connection OK" };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }

  private async listWpPosts(type: "posts" | "pages"): Promise<WpPost[]> {
    const posts: WpPost[] = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= 25) {
      const { data, totalPages: reported } = await this.requestWithHeaders(
        `/wp-json/wp/v2/${type}?per_page=100&page=${page}&status=publish,draft`,
      );
      totalPages = reported;
      if (Array.isArray(data)) posts.push(...(data as WpPost[]));
      page += 1;
    }
    return posts;
  }

  async listCatalog(): Promise<CatalogItemData[]> {
    const items: CatalogItemData[] = [];
    const mapPost = (post: WpPost, kind: "POST" | "PAGE"): CatalogItemData => {
      const seoTitle =
        (typeof post.meta?.["_yoast_wpseo_title"] === "string" ? (post.meta["_yoast_wpseo_title"] as string) : undefined) ??
        (typeof post.meta?.["rank_math_title"] === "string" ? (post.meta["rank_math_title"] as string) : undefined) ??
        post.yoast_head_json?.title;
      const seoDescription =
        (typeof post.meta?.["_yoast_wpseo_metadesc"] === "string"
          ? (post.meta["_yoast_wpseo_metadesc"] as string)
          : undefined) ??
        (typeof post.meta?.["rank_math_description"] === "string"
          ? (post.meta["rank_math_description"] as string)
          : undefined) ??
        post.yoast_head_json?.description;
      return {
        kind,
        externalId: String(post.id),
        title: decodeHtmlEntities(stripHtml(post.title?.rendered ?? "") || "(untitled)"),
        ...(post.link ? { url: post.link } : {}),
        ...(post.slug ? { handle: post.slug } : {}),
        ...(post.excerpt?.rendered
          ? { description: decodeHtmlEntities(stripHtml(post.excerpt.rendered)).slice(0, 5_000) }
          : post.content?.rendered
            ? { description: decodeHtmlEntities(stripHtml(post.content.rendered)).slice(0, 5_000) }
            : {}),
        ...(seoTitle ? { seoTitle } : {}),
        ...(seoDescription ? { seoDescription } : {}),
        available: post.status === "publish",
        raw: post as unknown as Record<string, unknown>,
      };
    };
    for (const post of await this.listWpPosts("posts")) items.push(mapPost(post, "POST"));
    for (const page of await this.listWpPosts("pages")) items.push(mapPost(page, "PAGE"));
    return items;
  }

  async updateSeoMetadata(externalId: string, targetType: string, fields: SeoMetadataFields): Promise<void> {
    const meta: Record<string, string> = {};
    if (fields.title !== undefined) {
      meta["_yoast_wpseo_title"] = fields.title;
      meta["rank_math_title"] = fields.title;
    }
    if (fields.description !== undefined) {
      meta["_yoast_wpseo_metadesc"] = fields.description;
      meta["rank_math_description"] = fields.description;
    }
    if (Object.keys(meta).length === 0) return;
    const resource = targetType.toUpperCase().includes("PAGE") ? "pages" : "posts";
    await this.request(`/wp-json/wp/v2/${resource}/${externalId}`, {
      method: "PATCH",
      body: { meta },
    });
  }
}
