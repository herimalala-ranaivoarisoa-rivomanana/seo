import { LOCAL_BUSINESS_PRIORITY_PROPS } from "../structured-data/schema-validator.js";
import type { AuditIssueDraft } from "./audit-rules.js";

/**
 * LOCAL-project LocalBusiness prioritization (Module 3 harmonization).
 * When a project's type is LOCAL, LocalBusiness structured data becomes a
 * first-class technical-audit concern: absence is HIGH severity, and
 * missing priority properties (name/address/telephone/openingHours/geo)
 * are reported explicitly. Non-LOCAL projects are unaffected.
 */

export interface LocalBusinessCheckInput {
  projectType: string;
  /** Raw LocalBusiness schema objects found on the website's pages. */
  localBusinessSchemas: Array<Record<string, unknown>>;
}

function hasProp(data: Record<string, unknown>, prop: string): boolean {
  const value = data[prop];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

/** Returns LOCAL-prioritized LocalBusiness drafts ([] for non-LOCAL projects). */
export function evaluateLocalBusinessChecks(input: LocalBusinessCheckInput): AuditIssueDraft[] {
  if (input.projectType !== "LOCAL") return [];

  if (input.localBusinessSchemas.length === 0) {
    return [
      {
        type: "LOCAL_BUSINESS_SCHEMA_MISSING",
        category: "TECHNICAL",
        severity: "HIGH",
        title: "LOCAL project has no LocalBusiness structured data",
        description:
          "This is a LOCAL project, but no LocalBusiness (or subtype) schema was found on any crawled page. LocalBusiness markup is how search engines and AI assistants understand your business name, address, phone, hours and location — without it, local visibility relies on inconsistent scraping.",
        technicalProof: { projectType: "LOCAL", localBusinessSchemasFound: 0, priorityProperties: [...LOCAL_BUSINESS_PRIORITY_PROPS] },
        solution:
          "Add LocalBusiness JSON-LD (name, address, telephone, openingHours, geo, url, sameAs) to the homepage/contact pages, generated from the same source of truth as your Google Business Profile.",
        impact: "High — local pack and map/AI-assistant eligibility.",
        effort: "MEDIUM",
      },
    ];
  }

  const issues: AuditIssueDraft[] = [];
  for (const schema of input.localBusinessSchemas) {
    const missing = LOCAL_BUSINESS_PRIORITY_PROPS.filter((prop) => !hasProp(schema, prop));
    if (missing.length === 0) continue;
    issues.push({
      type: "LOCAL_BUSINESS_SCHEMA_INCOMPLETE",
      category: "TECHNICAL",
      severity: "MEDIUM",
      title: `LocalBusiness schema is missing: ${missing.join(", ")}`,
      description: `A LocalBusiness schema exists but omits prioritized local properties (${missing.join(", ")}). For LOCAL projects these fields drive mapKnowledge, AI-assistant answers and call/direction actions.`,
      technicalProof: {
        projectType: "LOCAL",
        schemaType: typeof schema["@type"] === "string" ? schema["@type"] : "LocalBusiness",
        missingProperties: [...missing],
      },
      solution: `Populate the missing properties (${missing.join(", ")}) from your canonical business data and keep them in sync with your Google Business Profile.`,
      impact: "Medium — incomplete local knowledge panel data.",
      effort: "LOW",
    });
  }
  return issues;
}
