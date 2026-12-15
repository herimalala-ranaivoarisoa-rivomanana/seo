import { describe, expect, it } from "vitest";
import { evaluateLocalBusinessChecks } from "../../src/technical-seo/local-business.rules.js";

describe("evaluateLocalBusinessChecks (LOCAL prioritization)", () => {
  it("does nothing for non-LOCAL projects", () => {
    expect(evaluateLocalBusinessChecks({ projectType: "SAAS", localBusinessSchemas: [] })).toEqual([]);
    expect(evaluateLocalBusinessChecks({ projectType: "ECOMMERCE", localBusinessSchemas: [] })).toEqual([]);
    expect(evaluateLocalBusinessChecks({ projectType: "CONTENT", localBusinessSchemas: [] })).toEqual([]);
  });

  it("flags missing LocalBusiness schema as HIGH for LOCAL projects", () => {
    const issues = evaluateLocalBusinessChecks({ projectType: "LOCAL", localBusinessSchemas: [] });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.type).toBe("LOCAL_BUSINESS_SCHEMA_MISSING");
    expect(issues[0]?.severity).toBe("HIGH");
    const proof = issues[0]?.technicalProof as { priorityProperties: string[] };
    expect(proof.priorityProperties).toEqual(["name", "address", "telephone", "openingHours", "geo"]);
    expect(issues[0]?.solution).toContain("LocalBusiness");
  });

  it("lists missing priority properties for incomplete schemas", () => {
    const issues = evaluateLocalBusinessChecks({
      projectType: "LOCAL",
      localBusinessSchemas: [{ "@type": "LocalBusiness", name: "Acme Bakery" }],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.type).toBe("LOCAL_BUSINESS_SCHEMA_INCOMPLETE");
    const proof = issues[0]?.technicalProof as { missingProperties: string[] };
    expect(proof.missingProperties).toEqual(["address", "telephone", "openingHours", "geo"]);
    expect(issues[0]?.title).toContain("address");
  });

  it("passes complete LocalBusiness schemas (incl. subtypes)", () => {
    const issues = evaluateLocalBusinessChecks({
      projectType: "LOCAL",
      localBusinessSchemas: [
        {
          "@type": "Restaurant",
          name: "Acme Bakery",
          address: "1 Main St",
          telephone: "+1 555 0100",
          openingHours: "Mo-Fr 09:00-17:00",
          geo: { "@type": "GeoCoordinates", latitude: 1, longitude: 2 },
        },
      ],
    });
    expect(issues).toEqual([]);
  });
});
