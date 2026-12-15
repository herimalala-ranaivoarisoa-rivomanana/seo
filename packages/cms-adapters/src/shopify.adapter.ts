import {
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

export interface ShopifyAdapterConfig {
  /** Shop domain, e.g. `my-store.myshopify.com` (tests may pass a base URL override). */
  shopDomain: string;
  accessToken: string;
  apiVersion?: string;
  /** Full Admin API base override (tests/local proxies). Defaults to https://{shop}/admin/api/{version}. */
  apiBaseUrl?: string;
  fetchFn?: CmsFetchFn;
  sleepFn?: SleepFn;
  maxRetries?: number;
}

interface ShopifyProduct {
  id: number;
  title?: string;
  handle?: string;
  body_html?: string;
  status?: string;
  variants?: Array<{ price?: string; available?: boolean; id?: number }>;
  image?: { src?: string; alt?: string | null } | null;
  metafields?: Array<{ namespace?: string; key?: string; value?: string }>;
  [key: string]: unknown;
}

interface ShopifyCollection {
  id: number;
  title?: string;
  handle?: string;
  body_html?: string;
  image?: { src?: string; alt?: string | null } | null;
  [key: string]: unknown;
}

interface ShopifyPage {
  id: number;
  title?: string;
  handle?: string;
  body_html?: string;
  [key: string]: unknown;
}

/**
 * Shopify Admin REST adapter.
 * - Pagination follows `Link: <...page_info=...>; rel="next"` (cursor).
 * - HTTP 429 is retried with the Retry-After hint (bounded), then surfaces
 *   as `RateLimitedError` so callers apply their own backoff.
 * - SEO metadata updates write `global.title_tag` / `global.description_tag`
 *   metafields (Shopify's SEO fields) via the product/page metafields API.
 */
export class ShopifyAdapter implements CmsAdapter {
  private readonly baseUrl: string;
  private readonly fetchFn: CmsFetchFn;
  private readonly sleepFn: SleepFn;
  private readonly maxRetries: number;

  constructor(private readonly config: ShopifyAdapterConfig) {
    const version = config.apiVersion ?? "2024-10";
    const shop = config.shopDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
    this.baseUrl = (config.apiBaseUrl ?? `https://${shop}/admin/api/${version}`).replace(/\/$/, "");
    this.fetchFn = config.fetchFn ?? defaultFetchFn;
    this.sleepFn = config.sleepFn ?? defaultSleep;
    this.maxRetries = config.maxRetries ?? 2;
  }

  private headers(): Record<string, string> {
    return {
      "x-shopify-access-token": this.config.accessToken,
      "content-type": "application/json",
    };
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
    let lastRateLimit: RateLimitedError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers: this.headers(),
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      try {
        return await parseJsonResponse(response, "Shopify");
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
    throw lastRateLimit ?? new Error("Shopify request failed");
  }

  async healthCheck(): Promise<HealthCheckResult> {
    try {
      const data = (await this.request("/shop.json")) as { shop?: { name?: string; domain?: string } };
      return { ok: true, detail: data.shop?.name ?? data.shop?.domain ?? "Shopify connection OK" };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }

  private async listPaginated<T>(path: string, key: string): Promise<T[]> {
    const items: T[] = [];
    let nextPath: string | null = `${path}${path.includes("?") ? "&" : "?"}limit=250`;
    let pages = 0;
    while (nextPath && pages < 25) {
      const pagePath: string = nextPath;
      // Capture the raw fetch to read the Link header cursor.
      const response = await this.fetchWithCursor(pagePath);
      const data = (await parseJsonResponse(response, "Shopify")) as Record<string, unknown>;
      const list = (data[key] as T[] | undefined) ?? [];
      items.push(...list);
      nextPath = extractNextPagePath(response.headers.get("link"), this.baseUrl, path);
      pages += 1;
    }
    return items;
  }

  private async fetchWithCursor(path: string): Promise<Awaited<ReturnType<CmsFetchFn>>> {
    let lastRateLimit: RateLimitedError | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, { headers: this.headers() });
      if (response.status === 429) {
        try {
          await parseJsonResponse(response, "Shopify");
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
      return response;
    }
    throw lastRateLimit ?? new Error("Shopify request failed");
  }

  async listCatalog(): Promise<CatalogItemData[]> {
    const products = await this.listPaginated<ShopifyProduct>("/products.json", "products");
    const custom = await this.listPaginated<ShopifyCollection>("/custom_collections.json", "custom_collections");
    const smart = await this.listPaginated<ShopifyCollection>("/smart_collections.json", "smart_collections");
    const pages = await this.listPaginated<ShopifyPage>("/pages.json", "pages");
    const shopHost = this.shopHost();

    const items: CatalogItemData[] = [];
    for (const product of products) {
      const variants = product.variants ?? [];
      const firstVariant = variants[0];
      const price = firstVariant?.price !== undefined ? Number.parseFloat(firstVariant.price) : undefined;
      const seoTitle = findMetafield(product.metafields, "title_tag");
      const seoDescription = findMetafield(product.metafields, "description_tag");
      items.push({
        kind: "PRODUCT",
        externalId: String(product.id),
        title: product.title ?? "(untitled product)",
        ...(product.handle ? { handle: product.handle, url: `https://${shopHost}/products/${product.handle}` } : {}),
        ...(product.body_html ? { description: stripHtml(product.body_html).slice(0, 5_000) } : {}),
        ...(seoTitle ? { seoTitle } : {}),
        ...(seoDescription ? { seoDescription } : {}),
        ...(price !== undefined && Number.isFinite(price) ? { price } : {}),
        available: product.status === "active" && variants.some((v) => v.available !== false),
        ...(product.image?.src ? { imageUrl: product.image.src } : {}),
        ...(product.image?.alt ? { imageAlt: product.image.alt } : {}),
        raw: product as unknown as Record<string, unknown>,
      });
    }
    for (const collection of [...custom, ...smart]) {
      items.push({
        kind: "COLLECTION",
        externalId: String(collection.id),
        title: collection.title ?? "(untitled collection)",
        ...(collection.handle ? { handle: collection.handle, url: `https://${shopHost}/collections/${collection.handle}` } : {}),
        ...(collection.body_html ? { description: stripHtml(collection.body_html).slice(0, 5_000) } : {}),
        available: true,
        ...(collection.image?.src ? { imageUrl: collection.image.src } : {}),
        ...(collection.image?.alt ? { imageAlt: collection.image.alt } : {}),
        raw: collection as unknown as Record<string, unknown>,
      });
    }
    for (const page of pages) {
      items.push({
        kind: "PAGE",
        externalId: String(page.id),
        title: page.title ?? "(untitled page)",
        ...(page.handle ? { handle: page.handle, url: `https://${shopHost}/pages/${page.handle}` } : {}),
        ...(page.body_html ? { description: stripHtml(page.body_html).slice(0, 5_000) } : {}),
        available: true,
        raw: page as unknown as Record<string, unknown>,
      });
    }
    return items;
  }

  async updateSeoMetadata(externalId: string, targetType: string, fields: SeoMetadataFields): Promise<void> {
    const metafields: Array<{ namespace: string; key: string; value: string }> = [];
    if (fields.title !== undefined) metafields.push({ namespace: "global", key: "title_tag", value: fields.title });
    if (fields.description !== undefined) {
      metafields.push({ namespace: "global", key: "description_tag", value: fields.description });
    }
    if (metafields.length === 0) return;
    const resource = targetType.toUpperCase().includes("PAGE") ? "pages" : "products";
    const id = Number(externalId);
    await this.request(`/${resource}/${Number.isFinite(id) ? id : externalId}.json`, {
      method: "PUT",
      body: { [resource === "pages" ? "page" : "product"]: { id, metafields } },
    });
  }

  private shopHost(): string {
    try {
      return new URL(this.baseUrl).hostname;
    } catch {
      return this.config.shopDomain;
    }
  }
}

function findMetafield(metafields: ShopifyProduct["metafields"], key: string): string | undefined {
  return metafields?.find((m) => m.namespace === "global" && m.key === key)?.value;
}

/** Extracts the next-page path (`rel="next"`) from a Shopify Link header. */
export function extractNextPagePath(linkHeader: string | null, baseUrl: string, _resourcePath: string): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part.trim());
    if (match) {
      const url = match[1] as string;
      try {
        const parsed = new URL(url);
        return `${parsed.pathname.replace(/^.*\/admin\/api\/[^/]+/, "")}${parsed.search}`;
      } catch {
        return url.startsWith(baseUrl) ? url.slice(baseUrl.length) : url;
      }
    }
  }
  return null;
}

/** Builds the Shopify OAuth authorization URL (requires app credentials in env). */
export function buildShopifyAuthorizeUrl(params: {
  shopDomain: string;
  clientId: string;
  scopes: string[];
  redirectUri: string;
  state: string;
}): string {
  const shop = params.shopDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const query = new URLSearchParams({
    client_id: params.clientId,
    scope: params.scopes.join(","),
    redirect_uri: params.redirectUri,
    state: params.state,
  });
  return `https://${shop}/admin/oauth/authorize?${query.toString()}`;
}

/** Exchanges an OAuth code for a long-lived access token. */
export async function exchangeShopifyCode(params: {
  shopDomain: string;
  code: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: CmsFetchFn;
}): Promise<{ accessToken: string; scope?: string }> {
  const shop = params.shopDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const fetchFn = params.fetchFn ?? defaultFetchFn;
  const response = await fetchFn(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_id: params.clientId,
      client_secret: params.clientSecret,
      code: params.code,
    }),
  });
  const data = (await parseJsonResponse(response, "Shopify OAuth")) as {
    access_token?: string;
    scope?: string;
  };
  if (!data.access_token) throw new Error("Shopify OAuth response did not contain an access token");
  return { accessToken: data.access_token, ...(data.scope ? { scope: data.scope } : {}) };
}
