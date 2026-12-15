import type { StructuredFlags } from "../../ecommerce/ecommerce.rules.js";

/**
 * Derives presence flags (Product/Offer/price/availability/ratings/breadcrumbs)
 * from stored structured-data objects by walking nested values — offers and
 * ratings usually live nested inside the Product object.
 */
export function extractStructuredFlags(schemas: unknown): StructuredFlags {
  const flags: StructuredFlags = {
    hasProduct: false,
    hasOffer: false,
    hasPrice: false,
    hasAvailability: false,
    hasAggregateRating: false,
    hasBreadcrumbList: false,
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const rawType = record["@type"];
    const types = (Array.isArray(rawType) ? rawType : [rawType]).filter(
      (t): t is string => typeof t === "string",
    );
    for (const type of types) {
      if (type === "Product") flags.hasProduct = true;
      if (type === "Offer") {
        flags.hasOffer = true;
        if (record["price"] !== undefined && record["price"] !== null && record["price"] !== "") flags.hasPrice = true;
        if (record["availability"] !== undefined && record["availability"] !== null) flags.hasAvailability = true;
      }
      if (type === "AggregateRating" || type === "Review") flags.hasAggregateRating = true;
      if (type === "BreadcrumbList") flags.hasBreadcrumbList = true;
    }
    // Untyped nested offers ({ offers: { price: ... } } without @type) still count.
    if (record["offers"] !== undefined && record["offers"] !== null) {
      flags.hasOffer = true;
      const offers = Array.isArray(record["offers"]) ? record["offers"] : [record["offers"]];
      for (const offer of offers as Array<Record<string, unknown>>) {
        if (offer !== null && typeof offer === "object") {
          if (offer["price"] !== undefined && offer["price"] !== null && offer["price"] !== "") flags.hasPrice = true;
          if (offer["availability"] !== undefined) flags.hasAvailability = true;
        }
      }
    }
    for (const nested of Object.values(record)) visit(nested);
  };
  visit(schemas);
  return flags;
}

export const EMPTY_STRUCTURED_FLAGS: StructuredFlags = {
  hasProduct: false,
  hasOffer: false,
  hasPrice: false,
  hasAvailability: false,
  hasAggregateRating: false,
  hasBreadcrumbList: false,
};
