/**
 * Page-type classification shared by the E-commerce and SaaS engines.
 * Pure, deterministic URL/title/H1 signals — strongest signal wins, order:
 * pricing/comparison/alternative/docs/blog/use-case/feature/solution/industry
 * (SaaS intents) → filtered → product → collection → brand → category →
 * subcategory → OTHER. Homepage (root path) always wins first.
 */

export type PageTypeName =
  | "UNKNOWN"
  | "HOMEPAGE"
  | "CATEGORY"
  | "SUBCATEGORY"
  | "PRODUCT"
  | "BRAND"
  | "COLLECTION"
  | "FILTERED"
  | "FEATURE"
  | "SOLUTION"
  | "INDUSTRY"
  | "PRICING"
  | "COMPARISON"
  | "ALTERNATIVE"
  | "DOCUMENTATION"
  | "BLOG"
  | "USE_CASE"
  | "OTHER";

export interface ClassifiablePage {
  url: string;
  title?: string | null;
  h1?: string | null;
}

export interface PageClassification {
  pageType: PageTypeName;
  signals: string[];
}

const FILTERED_QUERY_KEYS = new Set([
  "color",
  "size",
  "price",
  "brand",
  "availability",
  "rating",
  "sort",
  "order",
  "filter",
  "material",
  "style",
]);

function hasSegment(segments: string[], candidates: string[]): boolean {
  return segments.some((s) => candidates.includes(s));
}

/** Classifies a page into exactly one PageType with its deciding signals. */
export function classifyPageType(page: ClassifiablePage): PageClassification {
  let parsed: URL | null = null;
  try {
    parsed = new URL(page.url);
  } catch {
    parsed = null;
  }
  const pathname = (parsed?.pathname ?? page.url).toLowerCase();
  const segments = pathname.split("/").filter(Boolean);
  const queryKeys = parsed ? [...parsed.searchParams.keys()] : [];
  const text = `${page.title ?? ""} ${page.h1 ?? ""}`.toLowerCase();

  if (segments.length === 0) return { pageType: "HOMEPAGE", signals: ["root path /"] };

  // Filtered/faceted pages: faceted query params or explicit filter segments.
  const matchedFilterKeys = queryKeys.filter((k) => FILTERED_QUERY_KEYS.has(k.toLowerCase()));
  if (matchedFilterKeys.length > 0 || hasSegment(segments, ["filter", "filters", "facets"])) {
    return {
      pageType: "FILTERED",
      signals: [
        ...(matchedFilterKeys.length > 0 ? [`query params: ${matchedFilterKeys.join(", ")}`] : []),
        ...(hasSegment(segments, ["filter", "filters", "facets"]) ? ["filter path segment"] : []),
      ],
    };
  }

  // SaaS intent pages (checked before generic commerce paths).
  if (hasSegment(segments, ["pricing", "plans", "preise"]) || /\bpricing\b/.test(text)) {
    return { pageType: "PRICING", signals: ["pricing path/title"] };
  }
  if (
    hasSegment(segments, ["compare", "comparison", "vs"]) ||
    /\b(vs\.?|versus|comparison)\b/.test(text) ||
    /\b(vs|versus)\b/.test(pathname)
  ) {
    return { pageType: "COMPARISON", signals: ["comparison path/title"] };
  }
  if (hasSegment(segments, ["alternatives", "alternative"]) || /\balternatives?\b/.test(text)) {
    return { pageType: "ALTERNATIVE", signals: ["alternative path/title"] };
  }
  if (hasSegment(segments, ["docs", "documentation", "help", "support", "manual", "guide", "guides"])) {
    return { pageType: "DOCUMENTATION", signals: ["documentation path segment"] };
  }
  if (hasSegment(segments, ["use-cases", "use-case", "customers", "case-studies", "case-study"])) {
    return { pageType: "USE_CASE", signals: ["use-case path segment"] };
  }
  if (hasSegment(segments, ["features", "feature", "platform", "product-tour"])) {
    return { pageType: "FEATURE", signals: ["feature path segment"] };
  }
  if (hasSegment(segments, ["solutions", "solution"])) {
    return { pageType: "SOLUTION", signals: ["solution path segment"] };
  }
  if (hasSegment(segments, ["industries", "industry", "sectors", "verticals"])) {
    return { pageType: "INDUSTRY", signals: ["industry path segment"] };
  }
  if (hasSegment(segments, ["blog", "news", "articles", "journal"])) {
    return { pageType: "BLOG", signals: ["blog path segment"] };
  }

  // E-commerce taxonomy.
  if (segments[0] === "products" || segments[0] === "product" || segments[0] === "item") {
    return { pageType: "PRODUCT", signals: [`${segments[0]} path segment`] };
  }
  if (segments[0] === "collections" || segments[0] === "collection") {
    return { pageType: "COLLECTION", signals: ["collections path segment"] };
  }
  if (segments[0] === "brands" || segments[0] === "brand" || segments[0] === "marques") {
    return { pageType: "BRAND", signals: ["brand path segment"] };
  }
  if (hasSegment(segments, ["categories", "category", "catalog", "catalogue"])) {
    return {
      pageType: segments.length >= 3 ? "SUBCATEGORY" : "CATEGORY",
      signals: ["category path segment"],
    };
  }
  if (/\b(product)\b/.test(text) && segments.length >= 2 && /\b(price|buy|add to cart|in stock)\b/.test(text)) {
    return { pageType: "PRODUCT", signals: ["product signals in title/H1"] };
  }
  if (segments.length >= 2 && hasSegment(segments, ["shop", "store"])) {
    return {
      pageType: segments.length >= 3 ? "SUBCATEGORY" : "CATEGORY",
      signals: ["shop/store taxonomy path"],
    };
  }

  return { pageType: "OTHER", signals: [] };
}
