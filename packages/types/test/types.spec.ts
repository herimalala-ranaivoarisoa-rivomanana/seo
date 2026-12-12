import { describe, expect, it } from "vitest";
import { PERMISSIONS, QUEUE_NAMES, ROLE_NAMES } from "../src/index";

describe("@seo/types constants", () => {
  it("exposes the five seeded roles", () => {
    expect(ROLE_NAMES).toEqual(["OWNER", "ADMIN", "SEO_MANAGER", "ANALYST", "VIEWER"]);
  });

  it("permission names are unique and follow <resource>:<action>", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const permission of PERMISSIONS) {
      expect(permission).toMatch(/^[a-z]+:[a-z]+$/);
    }
  });

  it("queue names cover the asynchronous foundations", () => {
    expect(Object.values(QUEUE_NAMES)).toContain("crawl");
    expect(Object.values(QUEUE_NAMES)).toContain("workflow");
  });
});
