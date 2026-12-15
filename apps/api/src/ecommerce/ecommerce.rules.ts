/**
 * E-commerce SEO rules (Module 3) — pure functions.
 * Page-level tailored audits by classified page type, plus the Product SEO
 * optimizer over imported catalog items. Every draft carries a plain
 * explanation, technical proof and a concrete fix.
 */

export type EcSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";

export interface EcommerceIssueDraft {
  type: string;
  category: "ONPAGE" | "TECHNICAL";
  severity: EcSeverity;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact?: string;
  effort?: "LOW" | "MEDIUM" | "HIGH";
}

export const ECOMMERCE_ISSUE_TYPES = [
  "EC_PRODUCT_TITLE_MISSING",
  "EC_PRODUCT_TITLE_TOO_LONG",
  "EC_PRODUCT_NO_SCHEMA",
  "EC_PRODUCT_NO_OFFER",
  "EC_PRODUCT_NO_PRICE",
  "EC_PRODUCT_NO_AVAILABILITY",
  "EC_PRODUCT_NO_REVIEWS",
  "EC_PRODUCT_NO_BREADCRUMB",
  "EC_PRODUCT_OUT_OF_STOCK",
  "EC_PRODUCT_DESCRIPTION_MISSING",
  "EC_PRODUCT_META_TOO_LONG",
  "EC_PRODUCT_NO_IMAGE",
  "EC_PRODUCT_NO_IMAGE_ALT",
  "EC_PRODUCT_UNAVAILABLE_LISTED",
  "EC_PRODUCT_VARIANT_DUPLICATES",
  "EC_SIMILAR_PRODUCTS",
  "EC_CATEGORY_THIN",
  "EC_CATEGORY_DEPTH",
  "EC_CATEGORY_NO_BREADCRUMB",
  "EC_COLLECTION_THIN",
  "EC_BRAND_THIN",
  "EC_FILTERED_INDEXABLE",
  "EC_PARAMETERIZED_URLS",
] as const;

export interface StructuredFlags {
  hasProduct: boolean;
  hasOffer: boolean;
  hasPrice: boolean;
  hasAvailability: boolean;
  hasAggregateRating: boolean;
  hasBreadcrumbList: boolean;
}

export interface EcommercePageInput {
  pageId: string;
  url: string;
  pageType: string;
  title: string | null;
  wordCount: number;
  depth: number;
  statusCode: number | null;
  canonicalUrl: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  flags: StructuredFlags;
  catalogAvailable?: boolean | null;
}

function hasNoindex(value: string | null | undefined): boolean {
  return Boolean(value && value.toLowerCase().split(/[\s,]+/).includes("noindex"));
}

/** Tailored per-page-type audit for a classified page. */
export function evaluateEcommercePage(input: EcommercePageInput): EcommerceIssueDraft[] {
  const issues: EcommerceIssueDraft[] = [];
  const push = (draft: EcommerceIssueDraft) => issues.push(draft);
  const title = input.title?.trim() ?? "";

  if (input.pageType === "PRODUCT") {
    if (title.length === 0) {
      push({
        type: "EC_PRODUCT_TITLE_MISSING",
        category: "ONPAGE",
        severity: "HIGH",
        title: "Product page has no title",
        description: "This product page has no <title>. The title is the product's main label in search results — without it, click-through and ranking suffer immediately.",
        technicalProof: { url: input.url },
        solution: "Set a unique product title (product name + key attribute + brand), ideally under 70 characters.",
        impact: "High — primary product discovery signal missing.",
        effort: "LOW",
      });
    } else if (title.length > 70) {
      push({
        type: "EC_PRODUCT_TITLE_TOO_LONG",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `Product title is too long (${title.length} characters)`,
        description: `The product title runs to ${title.length} characters and will likely truncate in search results, cutting attributes or brand.`,
        technicalProof: { url: input.url, title, length: title.length },
        solution: "Lead with the product name and most searched attribute; move the rest to the description.",
        effort: "LOW",
      });
    }
    if (!input.flags.hasProduct) {
      push({
        type: "EC_PRODUCT_NO_SCHEMA",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Product page has no Product structured data",
        description:
          "No Product (JSON-LD/Microdata/RDFa) markup was found on this product page. Without it, search engines cannot reliably show price, availability or ratings in rich results.",
        technicalProof: { url: input.url },
        solution: "Add Product JSON-LD with name, image and offers (price, currency, availability) generated from the live product data.",
        impact: "High — rich-result eligibility lost.",
        effort: "MEDIUM",
      });
    } else {
      if (!input.flags.hasOffer) {
        push({
          type: "EC_PRODUCT_NO_OFFER",
          category: "TECHNICAL",
          severity: "HIGH",
          title: "Product schema has no Offer",
          description:
            "The Product markup has no offers block, so price and availability cannot be extracted for rich results or shopping surfaces.",
          technicalProof: { url: input.url },
          solution: "Add an Offer nested in the Product schema with price, priceCurrency and availability mirroring the storefront values.",
          effort: "LOW",
        });
      } else {
        if (!input.flags.hasPrice) {
          push({
            type: "EC_PRODUCT_NO_PRICE",
            category: "TECHNICAL",
            severity: "HIGH",
            title: "Product Offer is missing a price",
            description: "The Offer exists but declares no price — price is a required property for Product rich results.",
            technicalProof: { url: input.url },
            solution: "Populate Offer.price from the current sellable variant price.",
            effort: "LOW",
          });
        }
        if (!input.flags.hasAvailability) {
          push({
            type: "EC_PRODUCT_NO_AVAILABILITY",
            category: "TECHNICAL",
            severity: "MEDIUM",
            title: "Product Offer is missing availability",
            description: "The Offer declares no availability (InStock/OutOfStock), so search engines cannot tell whether the item can be bought.",
            technicalProof: { url: input.url },
            solution: "Set Offer.availability from inventory state (https://schema.org/InStock or OutOfStock) and keep it in sync.",
            effort: "LOW",
          });
        }
      }
    }
    if (!input.flags.hasAggregateRating) {
      push({
        type: "EC_PRODUCT_NO_REVIEWS",
        category: "TECHNICAL",
        severity: "LOW",
        title: "No review/rating markup on product page",
        description:
          "No AggregateRating/Review structured data was found. Star ratings in results increase click-through; if the product genuinely has no reviews yet, this is informational only.",
        technicalProof: { url: input.url },
        solution: "If reviews exist, expose AggregateRating (ratingValue + reviewCount) in the Product schema; otherwise leave absent rather than fabricating ratings.",
        effort: "MEDIUM",
      });
    }
    if (!input.flags.hasBreadcrumbList) {
      push({
        type: "EC_PRODUCT_NO_BREADCRUMB",
        category: "TECHNICAL",
        severity: "LOW",
        title: "No BreadcrumbList structured data",
        description: "BreadcrumbList markup helps search engines display the category path in results instead of the raw URL.",
        technicalProof: { url: input.url },
        solution: "Add BreadcrumbList JSON-LD (Home › Category › Product) matching the visible breadcrumb.",
        effort: "LOW",
      });
    }
    if (input.catalogAvailable === false) {
      push({
        type: "EC_PRODUCT_OUT_OF_STOCK",
        category: "TECHNICAL",
        severity: "MEDIUM",
        title: "Out-of-stock product page remains indexable",
        description:
          "The catalog reports this product as unavailable, but the page is indexable. Decide deliberately: keep it indexed (preserve equity, offer notify-me/restock) or noindex it if discontinued.",
        technicalProof: { url: input.url, available: false },
        solution: "For temporary stock-outs keep the page with clear availability messaging; for discontinued items, noindex or redirect to the closest replacement.",
        effort: "LOW",
      });
    }
  }

  if (input.pageType === "CATEGORY" || input.pageType === "SUBCATEGORY") {
    if (input.wordCount < 250 && (input.statusCode === null || input.statusCode < 400)) {
      push({
        type: "EC_CATEGORY_THIN",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `Thin category page (${input.wordCount} words)`,
        description:
          "Category pages with almost no unique text compete on product listings alone and add little topical value. A short unique introduction (what, for whom, how to choose) materially helps.",
        technicalProof: { url: input.url, wordCount: input.wordCount, threshold: 250 },
        solution: "Add 200+ words of unique category guidance (buying criteria, sub-category links, FAQs) above the product grid.",
        impact: "Medium — weak topical relevance for the category head term.",
        effort: "MEDIUM",
      });
    }
    if (input.depth >= 4) {
      push({
        type: "EC_CATEGORY_DEPTH",
        category: "TECHNICAL",
        severity: "LOW",
        title: `Deeply nested category path (depth ${input.depth})`,
        description:
          "This category sits very deep in the crawl tree. Deep taxonomy dilutes internal-link authority and makes maintenance error-prone; flatten the hierarchy where possible.",
        technicalProof: { url: input.url, depth: input.depth },
        solution: "Flatten taxonomy levels (merge wrappers), and ensure hub pages link directly to deep categories.",
        effort: "MEDIUM",
      });
    }
    if (!input.flags.hasBreadcrumbList) {
      push({
        type: "EC_CATEGORY_NO_BREADCRUMB",
        category: "TECHNICAL",
        severity: "LOW",
        title: "Category page without BreadcrumbList markup",
        description: "Breadcrumb structured data is missing on this category page.",
        technicalProof: { url: input.url },
        solution: "Add BreadcrumbList JSON-LD matching the visible breadcrumb trail.",
        effort: "LOW",
      });
    }
  }

  if (input.pageType === "COLLECTION" && input.wordCount < 150) {
    push({
      type: "EC_COLLECTION_THIN",
      category: "ONPAGE",
      severity: "LOW",
      title: `Thin collection page (${input.wordCount} words)`,
      description: "This collection page has almost no unique text. A short editorial intro differentiates it from a bare product grid.",
      technicalProof: { url: input.url, wordCount: input.wordCount },
      solution: "Add a brief collection introduction (theme, highlights, guidance).",
      effort: "LOW",
    });
  }

  if (input.pageType === "BRAND" && input.wordCount < 150) {
    push({
      type: "EC_BRAND_THIN",
      category: "ONPAGE",
      severity: "LOW",
      title: `Thin brand page (${input.wordCount} words)`,
      description: "This brand hub has almost no unique text. Brand pages rank for “[brand]” queries — give them a short brand intro and range highlights.",
      technicalProof: { url: input.url, wordCount: input.wordCount },
      solution: "Add a concise brand overview and bestseller picks with internal links.",
      effort: "LOW",
    });
  }

  if (input.pageType === "FILTERED") {
    const indexable =
      (input.statusCode === null || input.statusCode < 400) &&
      !hasNoindex(input.metaRobots) &&
      !hasNoindex(input.xRobotsTag);
    if (indexable) {
      push({
        type: "EC_FILTERED_INDEXABLE",
        category: "TECHNICAL",
        severity: "MEDIUM",
        title: "Faceted/filtered page is indexable",
        description:
          "This filtered URL (parameters or filter path) can be indexed, multiplying near-duplicate URLs that dilute crawl budget and split signals. Most facet combinations should be excluded.",
        technicalProof: { url: input.url, canonicalUrl: input.canonicalUrl, metaRobots: input.metaRobots },
        solution:
          "Canonicalize filtered views to the clean category URL, noindex faceted pages, or allow-index only curated filter combinations with self-referencing canonicals.",
        impact: "Medium — crawl waste and duplicate competition.",
        effort: "MEDIUM",
      });
    }
  }

  return issues;
}

export interface CatalogItemForOptimization {
  kind: string;
  title: string;
  description?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  price?: number | null;
  available: boolean;
  imageUrl?: string | null;
  imageAlt?: string | null;
  raw?: Record<string, unknown>;
}

/** Product SEO optimizer drafts for one imported catalog item. */
export function evaluateCatalogItem(
  item: CatalogItemForOptimization,
  flags: StructuredFlags,
  hasLivePage: boolean,
): EcommerceIssueDraft[] {
  const issues: EcommerceIssueDraft[] = [];
  const push = (draft: EcommerceIssueDraft) => issues.push(draft);
  const effectiveTitle = (item.seoTitle ?? item.title ?? "").trim();
  const effectiveDescription = (item.seoDescription ?? "").trim();

  if (item.kind === "PRODUCT") {
    if (effectiveTitle.length === 0) {
      push({
        type: "EC_PRODUCT_TITLE_MISSING",
        category: "ONPAGE",
        severity: "HIGH",
        title: "Catalog product has no SEO title",
        description: "This product has neither an SEO title nor a usable product name to fall back on.",
        technicalProof: { title: item.title },
        solution: "Set the product name and an SEO title (name + key attribute) in the CMS.",
        effort: "LOW",
      });
    } else if (effectiveTitle.length > 70) {
      push({
        type: "EC_PRODUCT_TITLE_TOO_LONG",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `Product SEO title is too long (${effectiveTitle.length} characters)`,
        description: "Titles over ~70 characters truncate in results. Front-load the product name and the most searched attribute.",
        technicalProof: { seoTitle: item.seoTitle ?? null, title: item.title, length: effectiveTitle.length },
        solution: "Shorten the SEO title (CMS SEO field) to ≤70 characters.",
        effort: "LOW",
      });
    }
    if ((item.description ?? "").trim().length < 80) {
      push({
        type: "EC_PRODUCT_DESCRIPTION_MISSING",
        category: "ONPAGE",
        severity: "HIGH",
        title: "Product description is missing or very thin",
        description:
          "The product description is empty or under 80 characters. Thin descriptions fail to answer buyer questions and give search engines little to rank.",
        technicalProof: { descriptionLength: (item.description ?? "").trim().length },
        solution: "Write a benefit-led description (materials, dimensions, use cases, what's in the box) of several sentences.",
        impact: "High — conversion and ranking both suffer.",
        effort: "MEDIUM",
      });
    }
    if (effectiveDescription.length > 160) {
      push({
        type: "EC_PRODUCT_META_TOO_LONG",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: `SEO meta description is too long (${effectiveDescription.length} characters)`,
        description: "Meta descriptions over ~160 characters truncate in search results.",
        technicalProof: { seoDescription: item.seoDescription, length: effectiveDescription.length },
        solution: "Trim the meta description to ~155 characters keeping the key benefit and call to action.",
        effort: "LOW",
      });
    }
    if (!item.imageUrl) {
      push({
        type: "EC_PRODUCT_NO_IMAGE",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: "Product has no image",
        description: "Products without images lose rich-result imagery and marketplace eligibility in many surfaces.",
        technicalProof: { title: item.title },
        solution: "Add a primary product image (clear background, ≥1000px) in the CMS.",
        effort: "LOW",
      });
    } else if (!item.imageAlt || item.imageAlt.trim().length === 0) {
      push({
        type: "EC_PRODUCT_NO_IMAGE_ALT",
        category: "ONPAGE",
        severity: "LOW",
        title: "Primary product image has no alt text",
        description: "The main product image has no alt text, hurting accessibility and image-search relevance.",
        technicalProof: { imageUrl: item.imageUrl },
        solution: "Set descriptive alt text (product + key attribute), avoiding keyword stuffing.",
        effort: "LOW",
      });
    }
    if (item.price === null || item.price === undefined || item.price <= 0) {
      push({
        type: "EC_PRODUCT_NO_PRICE",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "Product has no price",
        description: "No positive price was imported for this product, so Offer markup and shopping surfaces cannot be generated completely.",
        technicalProof: { title: item.title, price: item.price ?? null },
        solution: "Set the sellable price (compare-at price optional) in the CMS and re-sync.",
        effort: "LOW",
      });
    }
    if (!item.available) {
      push({
        type: "EC_PRODUCT_UNAVAILABLE_LISTED",
        category: "TECHNICAL",
        severity: "INFO",
        title: "Product is marked unavailable in the catalog",
        description:
          "The CMS reports this product as unavailable/draft. Ensure it is excluded from sitemaps and feeds, or intentionally kept indexable with availability messaging if out-of-stock pages are a strategy.",
        technicalProof: { title: item.title, available: false },
        solution: "Align storefront visibility, sitemap and structured-data availability with this state.",
        effort: "LOW",
      });
    }
    const variants = Array.isArray(item.raw?.["variants"]) ? (item.raw["variants"] as Array<Record<string, unknown>>) : [];
    if (variants.length > 1) {
      const titles = variants.map((v) => String(v["title"] ?? "").trim().toLowerCase());
      const duplicateTitles = titles.length - new Set(titles).size;
      if (duplicateTitles > 0 || titles.some((t) => t.length === 0)) {
        push({
          type: "EC_PRODUCT_VARIANT_DUPLICATES",
          category: "TECHNICAL",
          severity: "MEDIUM",
          title: "Product variants have duplicate/empty titles",
          description:
            "Several variants share the same (or empty) title, making variant pages/feed entries indistinguishable and confusing both shoppers and crawlers.",
          technicalProof: { variantTitles: titles },
          solution: "Give each variant a distinct option title (size/color/material) in the CMS.",
          effort: "LOW",
        });
      }
    }
    if (hasLivePage) {
      if (!flags.hasProduct) {
        push({
          type: "EC_PRODUCT_NO_SCHEMA",
          category: "TECHNICAL",
          severity: "HIGH",
          title: "Live product page has no Product schema",
          description: "The storefront page for this product exposes no Product structured data, so price/availability/rating rich results are unavailable.",
          technicalProof: { title: item.title },
          solution: "Add Product JSON-LD (name, image, offers with price/currency/availability) from live product data.",
          effort: "MEDIUM",
        });
      } else if (!flags.hasOffer) {
        push({
          type: "EC_PRODUCT_NO_OFFER",
          category: "TECHNICAL",
          severity: "HIGH",
          title: "Product schema lacks offers",
          description: "Product markup exists but carries no Offer block with price and availability.",
          technicalProof: { title: item.title },
          solution: "Nest an Offer (price, priceCurrency, availability) inside the Product schema.",
          effort: "LOW",
        });
      }
      if (!flags.hasAggregateRating) {
        push({
          type: "EC_PRODUCT_NO_REVIEWS",
          category: "TECHNICAL",
          severity: "LOW",
          title: "No AggregateRating markup for this product",
          description: "No review aggregate was found. Add it only when real reviews exist — never fabricate ratings.",
          technicalProof: { title: item.title },
          solution: "Expose AggregateRating from the review system when review count > 0.",
          effort: "MEDIUM",
        });
      }
    }
  }
  return issues;
}

/** Token-set Jaccard similarity for duplicate/similar product detection. */
export function titleSimilarity(a: string, b: string): number {
  const tokens = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const setA = tokens(a);
  const setB = tokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export const SIMILAR_PRODUCT_THRESHOLD = 0.8;
