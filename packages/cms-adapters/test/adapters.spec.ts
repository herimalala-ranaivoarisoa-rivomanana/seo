import { describe, expect, it, vi } from "vitest";
import {
  RateLimitedError,
  ShopifyAdapter,
  WordPressAdapter,
  buildShopifyAuthorizeUrl,
  extractNextPagePath,
  type CmsFetchFn,
} from "../src/index.js";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  const normalized = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => normalized.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe("ShopifyAdapter", () => {
  it("lists products with cursor pagination and maps catalog fields", async () => {
    const calls: string[] = [];
    const fetchFn: CmsFetchFn = async (url) => {
      calls.push(url);
      if (url.includes("/products.json") && !url.includes("page_info=abc")) {
        return jsonResponse(
          200,
          {
            products: [
              {
                id: 1,
                title: "Widget",
                handle: "widget",
                body_html: "<p>Some <b>widget</b> description</p>",
                status: "active",
                variants: [{ price: "9.99", available: true }],
                image: { src: "https://cdn.example.com/w.jpg", alt: "Widget photo" },
              },
            ],
          },
          { link: `<https://shop.example.com/admin/api/2024-10/products.json?page_info=abc&limit=250>; rel="next"` },
        );
      }
      if (url.includes("page_info=abc")) {
        return jsonResponse(200, { products: [{ id: 2, title: "Gadget", handle: "gadget", variants: [{ price: "5.00", available: false }], status: "draft" }] });
      }
      if (url.includes("/custom_collections.json")) return jsonResponse(200, { custom_collections: [{ id: 9, title: "Summer", handle: "summer" }] });
      if (url.includes("/smart_collections.json")) return jsonResponse(200, { smart_collections: [] });
      if (url.includes("/pages.json")) return jsonResponse(200, { pages: [{ id: 7, title: "About", handle: "about", body_html: "<p>About us</p>" }] });
      throw new Error(`unexpected ${url}`);
    };
    const adapter = new ShopifyAdapter({ shopDomain: "shop.example.com", accessToken: "shpat_test", fetchFn, sleepFn: async () => undefined });
    const catalog = await adapter.listCatalog();
    const products = catalog.filter((c) => c.kind === "PRODUCT");
    expect(products).toHaveLength(2);
    expect(products[0]?.title).toBe("Widget");
    expect(products[0]?.price).toBe(9.99);
    expect(products[0]?.description).toBe("Some widget description");
    expect(products[0]?.available).toBe(true);
    expect(products[1]?.available).toBe(false); // draft status
    expect(catalog.some((c) => c.kind === "COLLECTION")).toBe(true);
    expect(catalog.some((c) => c.kind === "PAGE")).toBe(true);
    expect(calls.some((u) => u.includes("page_info=abc"))).toBe(true);
  });

  it("retries once on 429 honoring Retry-After, then succeeds", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const fetchFn: CmsFetchFn = async (url) => {
      if (url.endsWith("/shop.json")) {
        attempts += 1;
        if (attempts === 1) return jsonResponse(429, { errors: "slow down" }, { "retry-after": "2" });
        return jsonResponse(200, { shop: { name: "My Shop" } });
      }
      throw new Error("unexpected");
    };
    const adapter = new ShopifyAdapter({
      shopDomain: "shop.example.com",
      accessToken: "tok",
      fetchFn,
      sleepFn: async (ms) => { sleeps.push(ms); },
    });
    const health = await adapter.healthCheck();
    expect(health.ok).toBe(true);
    expect(health.detail).toBe("My Shop");
    expect(sleeps).toEqual([2000]);
  });

  it("surfaces persistent 429 as RateLimitedError", async () => {
    const fetchFn: CmsFetchFn = async () => jsonResponse(429, {}, { "retry-after": "1" });
    const adapter = new ShopifyAdapter({ shopDomain: "s.example.com", accessToken: "t", fetchFn, sleepFn: async () => undefined, maxRetries: 0 });
    await expect(adapter.healthCheck()).resolves.toMatchObject({ ok: false });
    await expect(adapter.listCatalog()).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("pushes SEO metafields to the product endpoint", async () => {
    let captured: { url: string; method?: string; body?: string } | null = null;
    const fetchFn: CmsFetchFn = async (url, init) => {
      captured = { url, method: init?.method, body: init?.body };
      return jsonResponse(200, { product: { id: 42 } });
    };
    const adapter = new ShopifyAdapter({ shopDomain: "shop.example.com", accessToken: "tok", fetchFn });
    await adapter.updateSeoMetadata("42", "SHOPIFY_PRODUCT", { title: "New Title", description: "New desc" });
    expect(captured?.url).toContain("/products/42.json");
    expect(captured?.method).toBe("PUT");
    const body = JSON.parse(captured?.body ?? "{}") as { product: { metafields: Array<{ key: string; value: string }> } };
    expect(body.product.metafields).toEqual([
      { namespace: "global", key: "title_tag", value: "New Title" },
      { namespace: "global", key: "description_tag", value: "New desc" },
    ]);
  });

  it("builds OAuth authorize URLs and extracts next cursors", () => {
    const url = buildShopifyAuthorizeUrl({
      shopDomain: "https://my-shop.myshopify.com/",
      clientId: "cid",
      scopes: ["read_products", "write_products"],
      redirectUri: "https://app.example.com/callback",
      state: "xyz",
    });
    expect(url).toContain("https://my-shop.myshopify.com/admin/oauth/authorize?");
    expect(url).toContain("client_id=cid");
    expect(url).toContain("redirect_uri=https%3A%2F%2Fapp.example.com%2Fcallback");
    expect(
      extractNextPagePath(`<https://s.myshopify.com/admin/api/2024-10/products.json?page_info=p2>; rel="next"`, "https://s.myshopify.com/admin/api/2024-10", "/products.json"),
    ).toBe("/products.json?page_info=p2");
  });
});

describe("WordPressAdapter", () => {
  it("sends Basic auth, lists posts with pagination and maps Yoast fields", async () => {
    const seenAuth: Array<string | undefined> = [];
    const fetchFn: CmsFetchFn = async (url, init) => {
      seenAuth.push(init?.headers?.authorization);
      if (url.includes("/wp/v2/users/me")) return jsonResponse(200, { name: "Admin User" });
      if (url.includes("/wp/v2/posts") && url.includes("page=1")) {
        return jsonResponse(
          200,
          [
            {
              id: 11,
              title: { rendered: "Hello &#8217; World" },
              excerpt: { rendered: "<p>Excerpt text</p>" },
              link: "https://wp.example.com/hello",
              slug: "hello",
              status: "publish",
              yoast_head_json: { title: "Yoast Title", description: "Yoast Desc" },
            },
          ],
          { "x-wp-totalpages": "1" },
        );
      }
      if (url.includes("/wp/v2/pages")) return jsonResponse(200, [], { "x-wp-totalpages": "1" });
      throw new Error(`unexpected ${url}`);
    };
    const adapter = new WordPressAdapter({
      siteUrl: "https://wp.example.com",
      username: "admin",
      applicationPassword: "app pass word",
      fetchFn,
      sleepFn: async () => undefined,
    });
    const health = await adapter.healthCheck();
    expect(health.ok).toBe(true);
    expect(seenAuth[0]).toBe(`Basic ${Buffer.from("admin:app pass word").toString("base64")}`);

    const catalog = await adapter.listCatalog();
    expect(catalog).toHaveLength(1);
    expect(catalog[0]?.kind).toBe("POST");
    expect(catalog[0]?.title).toBe("Hello ’ World");
    expect(catalog[0]?.seoTitle).toBe("Yoast Title");
    expect(catalog[0]?.seoDescription).toBe("Yoast Desc");
  });

  it("patches Yoast + Rank Math meta on metadata update", async () => {
    let captured: { url: string; method?: string; body?: string } | null = null;
    const v = vi.fn();
    void v;
    const fetchFn: CmsFetchFn = async (url, init) => {
      captured = { url, method: init?.method, body: init?.body };
      return jsonResponse(200, { id: 5 });
    };
    const adapter = new WordPressAdapter({
      siteUrl: "https://wp.example.com/",
      username: "admin",
      applicationPassword: "secret",
      fetchFn,
    });
    await adapter.updateSeoMetadata("5", "WORDPRESS_PAGE", { title: "T2", description: "D2" });
    expect(captured?.url).toBe("https://wp.example.com/wp-json/wp/v2/pages/5");
    expect(captured?.method).toBe("PATCH");
    const body = JSON.parse(captured?.body ?? "{}") as { meta: Record<string, string> };
    expect(body.meta["_yoast_wpseo_title"]).toBe("T2");
    expect(body.meta["rank_math_title"]).toBe("T2");
    expect(body.meta["_yoast_wpseo_metadesc"]).toBe("D2");
    expect(body.meta["rank_math_description"]).toBe("D2");
  });

  it("reports unhealthy when the API rejects credentials", async () => {
    const fetchFn: CmsFetchFn = async () => jsonResponse(401, { code: "rest_forbidden" });
    const adapter = new WordPressAdapter({ siteUrl: "https://wp.example.com", username: "x", applicationPassword: "bad", fetchFn });
    const health = await adapter.healthCheck();
    expect(health.ok).toBe(false);
  });
});
