import { describe, expect, it } from "vitest";
import { validateSchema, validateSchemas } from "../../src/structured-data/schema-validator.js";

describe("validateSchema", () => {
  it("accepts a complete Product and marks it rich-result eligible", () => {
    const result = validateSchema({
      source: "json-ld",
      data: {
        "@type": "Product",
        name: "Widget Pro",
        offers: { "@type": "Offer", price: "9.99", priceCurrency: "USD" },
        aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", reviewCount: "120" },
      },
    });
    expect(result.valid).toBe(true);
    expect(result.type).toBe("Product");
    expect(result.eligibleRichResult).toBe(true);
    expect(result.missingRecommended).toEqual(["image", "description"]);
  });

  it("flags missing required properties (Offer price/currency)", () => {
    const result = validateSchema({ source: "json-ld", data: { "@type": "Offer", availability: "InStock" } });
    expect(result.valid).toBe(false);
    expect(result.missingRequired).toEqual(["price", "priceCurrency"]);
  });

  it("flags Article without headline", () => {
    const result = validateSchema({ source: "microdata", data: { "@type": "Article", author: "Ada" } });
    expect(result.valid).toBe(false);
    expect(result.missingRequired).toContain("headline");
  });

  it("validates FAQPage/BreadcrumbList list requirements", () => {
    const faqEmpty = validateSchema({ source: "json-ld", data: { "@type": "FAQPage", mainEntity: [] } });
    expect(faqEmpty.valid).toBe(false);
    expect(faqEmpty.missingRequired).toContain("mainEntity");

    const crumbs = validateSchema({
      source: "json-ld",
      data: { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home" }] },
    });
    expect(crumbs.valid).toBe(true);
    expect(crumbs.eligibleRichResult).toBe(true);
  });

  it("maps LocalBusiness subtypes to LocalBusiness rules", () => {
    const result = validateSchema({
      source: "rdfa",
      data: { "@type": "Restaurant", name: "Chez Ada", telephone: "+33 1 00 00 00 00" },
    });
    expect(result.type).toBe("LocalBusiness");
    expect(result.valid).toBe(true);
    expect(result.missingRecommended).toContain("address");
  });

  it("reports parse errors as invalid with no type", () => {
    const result = validateSchema({ source: "json-ld", data: {}, parseError: "Unexpected token < in JSON" });
    expect(result.valid).toBe(false);
    expect(result.type).toBeNull();
    expect(result.errors[0]).toContain("Unexpected token");
  });

  it("detects visible-content mismatches for name/headline and Offer price", () => {
    const visible = "Welcome to the Widget Pro store page with great deals today";
    const ok = validateSchema(
      { source: "json-ld", data: { "@type": "Product", name: "Widget Pro" } },
      visible,
    );
    expect(ok.contentMismatches).toEqual([]);

    const mismatch = validateSchema(
      { source: "json-ld", data: { "@type": "Product", name: "Invisible Gizmo" } },
      visible,
    );
    expect(mismatch.contentMismatches[0]).toContain("Invisible Gizmo");

    const priceMismatch = validateSchema(
      { source: "json-ld", data: { "@type": "Offer", price: "999.00", priceCurrency: "USD" } },
      "Only 9.99 today",
    );
    expect(priceMismatch.contentMismatches[0]).toContain("999");
  });

  it("validates batches preserving order", () => {
    const results = validateSchemas([
      { source: "json-ld", data: { "@type": "WebSite", name: "Ex", url: "https://ex.com" } },
      { source: "microdata", data: { "@type": "Review", author: "Bob" } },
    ]);
    expect(results).toHaveLength(2);
    expect(results[0]?.valid).toBe(true);
    expect(results[1]?.valid).toBe(false);
    expect(results[1]?.missingRequired).toContain("reviewBody");
  });
});
