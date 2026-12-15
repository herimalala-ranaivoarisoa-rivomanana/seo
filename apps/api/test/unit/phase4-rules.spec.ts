import { describe, expect, it } from "vitest";
import { classifyPageType } from "../../src/common/seo/page-classifier.js";
import {
  evaluateCatalogItem,
  evaluateEcommercePage,
  titleSimilarity,
  type EcommercePageInput,
} from "../../src/ecommerce/ecommerce.rules.js";
import {
  detectCannibalization,
  evaluateIntentMapping,
  type IntentMappingEntry,
} from "../../src/saas/saas-rules.js";

describe("classifyPageType", () => {
  it("classifies homepage, product, category, subcategory, collection, brand, filtered", () => {
    expect(classifyPageType({ url: "https://ex.com/" }).pageType).toBe("HOMEPAGE");
    expect(classifyPageType({ url: "https://ex.com/products/widget-pro" }).pageType).toBe("PRODUCT");
    expect(classifyPageType({ url: "https://ex.com/categories/shoes" }).pageType).toBe("CATEGORY");
    expect(classifyPageType({ url: "https://ex.com/categories/shoes/running" }).pageType).toBe("SUBCATEGORY");
    expect(classifyPageType({ url: "https://ex.com/collections/summer" }).pageType).toBe("COLLECTION");
    expect(classifyPageType({ url: "https://ex.com/brands/acme" }).pageType).toBe("BRAND");
    expect(classifyPageType({ url: "https://ex.com/clothing?color=red&size=m" }).pageType).toBe("FILTERED");
    expect(classifyPageType({ url: "https://ex.com/shop?sort=price" }).pageType).toBe("FILTERED");
  });

  it("classifies SaaS page kinds before generic commerce paths", () => {
    expect(classifyPageType({ url: "https://ex.com/pricing" }).pageType).toBe("PRICING");
    expect(classifyPageType({ url: "https://ex.com/features/analytics" }).pageType).toBe("FEATURE");
    expect(classifyPageType({ url: "https://ex.com/solutions/for-agencies" }).pageType).toBe("SOLUTION");
    expect(classifyPageType({ url: "https://ex.com/industries/healthcare" }).pageType).toBe("INDUSTRY");
    expect(classifyPageType({ url: "https://ex.com/compare/acme-vs-rival" }).pageType).toBe("COMPARISON");
    expect(classifyPageType({ url: "https://ex.com/alternatives/tool-x" }).pageType).toBe("ALTERNATIVE");
    expect(classifyPageType({ url: "https://ex.com/docs/getting-started" }).pageType).toBe("DOCUMENTATION");
    expect(classifyPageType({ url: "https://ex.com/blog/seo-tips" }).pageType).toBe("BLOG");
    expect(classifyPageType({ url: "https://ex.com/use-cases/retail" }).pageType).toBe("USE_CASE");
    expect(classifyPageType({ url: "https://ex.com/company/careers" }).pageType).toBe("OTHER");
  });

  it("uses title signals for comparison pages", () => {
    expect(
      classifyPageType({ url: "https://ex.com/tools", title: "Acme vs Globex — Full Comparison" }).pageType,
    ).toBe("COMPARISON");
  });
});

function productPage(overrides: Partial<EcommercePageInput> = {}): EcommercePageInput {
  return {
    pageId: "p1",
    url: "https://ex.com/products/widget",
    pageType: "PRODUCT",
    title: "Widget Pro",
    wordCount: 400,
    depth: 2,
    statusCode: 200,
    canonicalUrl: null,
    metaRobots: null,
    xRobotsTag: null,
    flags: {
      hasProduct: true,
      hasOffer: true,
      hasPrice: true,
      hasAvailability: true,
      hasAggregateRating: true,
      hasBreadcrumbList: true,
    },
    ...overrides,
  };
}

describe("evaluateEcommercePage", () => {
  it("passes a complete product page", () => {
    expect(evaluateEcommercePage(productPage())).toEqual([]);
  });

  it("flags missing schema/offer/price/availability/reviews/breadcrumb on product pages", () => {
    const issues = evaluateEcommercePage(
      productPage({
        flags: {
          hasProduct: false,
          hasOffer: false,
          hasPrice: false,
          hasAvailability: false,
          hasAggregateRating: false,
          hasBreadcrumbList: false,
        },
      }),
    );
    const types = issues.map((i) => i.type);
    expect(types).toContain("EC_PRODUCT_NO_SCHEMA");
    expect(types).toContain("EC_PRODUCT_NO_REVIEWS");
    expect(types).toContain("EC_PRODUCT_NO_BREADCRUMB");
  });

  it("flags thin category and deep taxonomy", () => {
    const issues = evaluateEcommercePage(
      productPage({ pageType: "SUBCATEGORY", url: "https://ex.com/categories/a/b/c", wordCount: 60, depth: 4 }),
    );
    const types = issues.map((i) => i.type);
    expect(types).toContain("EC_CATEGORY_THIN");
    expect(types).toContain("EC_CATEGORY_DEPTH");
  });

  it("flags indexable filtered pages", () => {
    const issues = evaluateEcommercePage(productPage({ pageType: "FILTERED", url: "https://ex.com/c?color=red" }));
    expect(issues.map((i) => i.type)).toContain("EC_FILTERED_INDEXABLE");
    const noindexed = evaluateEcommercePage(
      productPage({ pageType: "FILTERED", metaRobots: "noindex" }),
    );
    expect(noindexed.map((i) => i.type)).not.toContain("EC_FILTERED_INDEXABLE");
  });
});

describe("evaluateCatalogItem + titleSimilarity", () => {
  const flags = {
    hasProduct: true,
    hasOffer: true,
    hasPrice: true,
    hasAvailability: true,
    hasAggregateRating: true,
    hasBreadcrumbList: true,
  };

  it("passes a complete catalog product", () => {
    const issues = evaluateCatalogItem(
      {
        kind: "PRODUCT",
        title: "Widget Pro",
        description: "A thorough widget description with materials dimensions and warranty details included here.",
        seoTitle: "Widget Pro — Best Widget 2026",
        seoDescription: "Buy the Widget Pro with free shipping and a two year warranty included today.",
        price: 49.9,
        available: true,
        imageUrl: "https://cdn.ex.com/w.jpg",
        imageAlt: "Widget Pro front view",
        raw: { variants: [{ title: "Red / L" }, { title: "Blue / L" }] },
      },
      flags,
      true,
    );
    expect(issues).toEqual([]);
  });

  it("flags missing description/price/image and duplicate variant titles", () => {
    const issues = evaluateCatalogItem(
      {
        kind: "PRODUCT",
        title: "Widget",
        description: "",
        price: null,
        available: false,
        imageUrl: null,
        raw: { variants: [{ title: "Default" }, { title: "Default" }] },
      },
      flags,
      false,
    );
    const types = issues.map((i) => i.type);
    expect(types).toContain("EC_PRODUCT_DESCRIPTION_MISSING");
    expect(types).toContain("EC_PRODUCT_NO_PRICE");
    expect(types).toContain("EC_PRODUCT_NO_IMAGE");
    expect(types).toContain("EC_PRODUCT_UNAVAILABLE_LISTED");
    expect(types).toContain("EC_PRODUCT_VARIANT_DUPLICATES");
  });

  it("computes token Jaccard similarity", () => {
    expect(titleSimilarity("red running shoes men", "red running shoes women")).toBeCloseTo(0.6, 5);
    expect(titleSimilarity("a b c", "a b c")).toBe(1);
    expect(titleSimilarity("alpha", "beta")).toBe(0);
  });
});

describe("SaaS intent mapping", () => {
  function entry(overrides: Partial<IntentMappingEntry> = {}): IntentMappingEntry {
    return {
      keywordId: "k1",
      term: "seo pricing",
      intent: "TRANSACTIONAL",
      targetPageId: "p1",
      targetUrl: "https://ex.com/pricing",
      pageType: "PRICING",
      role: "PRIMARY",
      ...overrides,
    };
  }

  it("aligns transactional → pricing with signup goal", () => {
    const evaluated = evaluateIntentMapping(entry());
    expect(evaluated.mismatch).toBe(false);
    expect(evaluated.conversionGoal).toBe("Signup / Purchase");
  });

  it("flags transactional → blog as mismatch", () => {
    const evaluated = evaluateIntentMapping(entry({ pageType: "BLOG", targetUrl: "https://ex.com/blog/x" }));
    expect(evaluated.mismatch).toBe(true);
    expect(evaluated.mismatchReason).toContain("transactional");
  });

  it("detects same-page same-intent cannibalization and same-term splits", () => {
    const groups = detectCannibalization([
      entry({ keywordId: "k1", term: "seo pricing" }),
      entry({ keywordId: "k2", term: "seo tool pricing" }),
      entry({ keywordId: "k3", term: "seo pricing tools", targetPageId: "p2", targetUrl: "https://ex.com/other" }),
    ]);
    expect(groups.some((g) => g.kind === "same-page-same-intent")).toBe(true);
    // "seo pricing" vs "seo pricing tools" token sets differ → only same-page group for k1/k2.
    const sameTerm = detectCannibalization([
      entry({ keywordId: "k1", term: "seo audit" }),
      entry({ keywordId: "k2", term: "audit seo", targetPageId: "p2" }),
    ]);
    expect(sameTerm.some((g) => g.kind === "same-term-different-pages")).toBe(true);
  });
});
