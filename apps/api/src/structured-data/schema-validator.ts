/**
 * Schema.org validation (Module 2) — pure functions over extracted objects.
 * Extraction happens in the worker crawler (JSON-LD / Microdata / RDFa);
 * this validator checks required/recommended properties per type and,
 * when visible page text is supplied, mismatches with visible content.
 */

export type SchemaSource = "json-ld" | "microdata" | "rdfa";

export interface SchemaValidationInput {
  source: string;
  data: Record<string, unknown>;
  /** Present when extraction failed to parse this block at all. */
  parseError?: string;
}

export interface SchemaValidationResult {
  type: string | null;
  source: string;
  valid: boolean;
  missingRequired: string[];
  missingRecommended: string[];
  contentMismatches: string[];
  eligibleRichResult: boolean;
  errors: string[];
}

interface SchemaRule {
  required: string[];
  recommended: string[];
}

/** Required/recommended properties per supported Schema.org type (SPEC Module 2). */
export const SCHEMA_RULES: Record<string, SchemaRule> = {
  Organization: { required: ["name"], recommended: ["url", "logo", "sameAs"] },
  LocalBusiness: {
    required: ["name"],
    recommended: ["address", "telephone", "openingHours", "geo", "url", "priceRange"],
  },
  Product: { required: ["name"], recommended: ["image", "description", "offers", "aggregateRating"] },
  Offer: { required: ["price", "priceCurrency"], recommended: ["availability", "url"] },
  Review: { required: ["author", "reviewBody"], recommended: ["reviewRating", "datePublished"] },
  AggregateRating: { required: ["ratingValue", "reviewCount"], recommended: ["bestRating"] },
  Article: { required: ["headline"], recommended: ["author", "datePublished", "image"] },
  BlogPosting: { required: ["headline"], recommended: ["author", "datePublished", "image"] },
  BreadcrumbList: { required: ["itemListElement"], recommended: [] },
  FAQPage: { required: ["mainEntity"], recommended: [] },
  SoftwareApplication: { required: ["name"], recommended: ["applicationCategory", "operatingSystem", "offers"] },
  WebSite: { required: ["name", "url"], recommended: ["potentialAction"] },
  WebPage: { required: ["name"], recommended: ["description"] },
};

/**
 * Properties prioritized for LOCAL projects by the Technical Audit
 * (address/telephone/openingHours/geo/name) — see local-business.rules.
 */
export const LOCAL_BUSINESS_PRIORITY_PROPS = ["name", "address", "telephone", "openingHours", "geo"] as const;

/** True when a raw Schema.org `@type` value denotes a LocalBusiness (incl. subtypes). */
export function isLocalBusinessSchemaType(rawType: unknown): boolean {
  const values = Array.isArray(rawType) ? rawType : [rawType];
  return values.some(
    (v) => typeof v === "string" && (v === "LocalBusiness" || LOCAL_BUSINESS_SUBTYPES.has(v.split(/[\s/]+/).filter(Boolean).pop() ?? "")),
  );
}

/** LocalBusiness subtypes accepted as LocalBusiness for rule purposes. */
const LOCAL_BUSINESS_SUBTYPES = new Set([
  "Bakery",
  "FoodEstablishment",
  "Restaurant",
  "Store",
  "ProfessionalService",
  "MedicalBusiness",
  "LegalService",
  "HomeAndConstructionBusiness",
]);

/** Types eligible for Google rich results when valid. */
export const RICH_RESULT_ELIGIBLE_TYPES = new Set([
  "Product",
  "Article",
  "BlogPosting",
  "BreadcrumbList",
  "FAQPage",
  "SoftwareApplication",
  "WebSite",
  "LocalBusiness",
  "Review",
  "AggregateRating",
  "Organization",
]);

function resolveRuleType(rawType: string): string {
  const short = rawType.split(/[\s/]+/).filter(Boolean).pop() ?? rawType;
  if (LOCAL_BUSINESS_SUBTYPES.has(short)) return "LocalBusiness";
  return short;
}

function hasProperty(data: Record<string, unknown>, prop: string): boolean {
  const value = data[prop];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/** Normalizes text for visible-content comparison (lowercase, collapsed spaces). */
export function normalizeVisibleText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function stringValueOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return null;
}

/**
 * Validates one extracted schema object.
 * `visibleText` (optional) enables content-mismatch checks: the schema's
 * identifying name/headline (and Offer price) should appear in the
 * visible page text.
 */
export function validateSchema(input: SchemaValidationInput, visibleText?: string): SchemaValidationResult {
  const errors: string[] = [];
  if (input.parseError) errors.push(input.parseError);

  const rawType = input.data["@type"];
  const typeValue = Array.isArray(rawType) ? rawType.find((t) => typeof t === "string") : rawType;
  const type = typeof typeValue === "string" ? resolveRuleType(typeValue) : null;

  if (errors.length > 0 || type === null) {
    return {
      type,
      source: input.source,
      valid: false,
      missingRequired: [],
      missingRecommended: [],
      contentMismatches: [],
      eligibleRichResult: false,
      errors: errors.length > 0 ? errors : ["Missing @type"],
    };
  }

  const rule = SCHEMA_RULES[type];
  if (!rule) {
    return {
      type,
      source: input.source,
      valid: true,
      missingRequired: [],
      missingRecommended: [],
      contentMismatches: [],
      eligibleRichResult: RICH_RESULT_ELIGIBLE_TYPES.has(type),
      errors: [],
    };
  }

  const missingRequired = rule.required.filter((prop) => !hasProperty(input.data, prop));
  // Structural checks for list-like required properties.
  if (type === "BreadcrumbList" && hasProperty(input.data, "itemListElement")) {
    const items = input.data["itemListElement"];
    if (!Array.isArray(items) || items.length === 0) {
      if (!missingRequired.includes("itemListElement")) missingRequired.push("itemListElement");
    }
  }
  if (type === "FAQPage" && hasProperty(input.data, "mainEntity")) {
    const entities = input.data["mainEntity"];
    if (!Array.isArray(entities) || entities.length === 0) {
      if (!missingRequired.includes("mainEntity")) missingRequired.push("mainEntity");
    }
  }
  const missingRecommended = rule.recommended.filter((prop) => !hasProperty(input.data, prop));

  const contentMismatches: string[] = [];
  if (visibleText) {
    const visible = normalizeVisibleText(visibleText);
    const nameProp = type === "Article" || type === "BlogPosting" ? "headline" : "name";
    const nameValue = stringValueOf(input.data[nameProp]);
    if (nameValue && normalizeVisibleText(nameValue).length >= 3 && !visible.includes(normalizeVisibleText(nameValue))) {
      contentMismatches.push(`${nameProp} "${nameValue}" not found in visible page content`);
    }
    if (type === "Offer") {
      const price = stringValueOf(input.data["price"]);
      if (price && !visible.includes(price.replace(/\.00$/, "")) && !visible.includes(price)) {
        contentMismatches.push(`price "${price}" not found in visible page content`);
      }
    }
  }

  const valid = missingRequired.length === 0;
  return {
    type,
    source: input.source,
    valid,
    missingRequired,
    missingRecommended,
    contentMismatches,
    eligibleRichResult: valid && RICH_RESULT_ELIGIBLE_TYPES.has(type),
    errors: [],
  };
}

/** Validates a batch of extracted schemas (optionally against visible text). */
export function validateSchemas(inputs: SchemaValidationInput[], visibleText?: string): SchemaValidationResult[] {
  return inputs.map((input) => validateSchema(input, visibleText));
}
