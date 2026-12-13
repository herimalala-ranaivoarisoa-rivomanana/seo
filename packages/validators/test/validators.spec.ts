import { describe, expect, it } from "vitest";
import {
  bulkKeywordsSchema,
  classifyKeywordSchema,
  createKeywordGroupSchema,
  createKeywordSchema,
  createKeywordTargetSchema,
  createProjectSchema,
  createWebsiteSchema,
  inviteMemberSchema,
  paginationSchema,
  registerSchema,
} from "../src/index";

describe("registerSchema", () => {
  it("accepts a valid payload and normalizes the email", () => {
    const parsed = registerSchema.parse({
      email: "  User@Example.COM ",
      password: "supersecret1",
      organizationName: "Acme",
    });
    expect(parsed.email).toBe("user@example.com");
  });

  it("rejects short passwords and invalid emails", () => {
    expect(() => registerSchema.parse({ email: "nope", password: "short", organizationName: "Acme" })).toThrow();
    expect(() => registerSchema.parse({ email: "a@b.co", password: "short", organizationName: "Acme" })).toThrow();
  });
});

describe("inviteMemberSchema", () => {
  it("only accepts seeded role names", () => {
    expect(inviteMemberSchema.parse({ email: "a@b.co", roleName: "ANALYST" }).roleName).toBe("ANALYST");
    expect(() => inviteMemberSchema.parse({ email: "a@b.co", roleName: "SUPERUSER" })).toThrow();
  });
});

describe("Phase 2 schemas", () => {
  it("createProjectSchema defaults type and rejects empty names", () => {
    expect(createProjectSchema.parse({ name: "Acme" }).type).toBe("ECOMMERCE");
    expect(() => createProjectSchema.parse({ name: "  " })).toThrow();
    expect(() => createProjectSchema.parse({ name: "Acme", type: "BLOG" })).toThrow();
  });

  it("createWebsiteSchema requires a valid URL", () => {
    expect(createWebsiteSchema.parse({ url: "https://example.com", name: "Main" }).type).toBe("MAIN");
    expect(() => createWebsiteSchema.parse({ url: "example.com", name: "Main" })).toThrow();
  });

  it("createKeywordSchema defaults language/country and leaves intent optional for auto-classification", () => {
    const parsed = createKeywordSchema.parse({ term: "seo tools" });
    expect(parsed.language).toBe("en");
    expect(parsed.country).toBe("US");
    expect(parsed.intent).toBeUndefined();
    expect(createKeywordSchema.parse({ term: "seo tools", intent: "COMMERCIAL" }).intent).toBe("COMMERCIAL");
  });

  it("bulkKeywordsSchema caps at 500 entries", () => {
    const one = { term: "kw" };
    expect(bulkKeywordsSchema.safeParse({ keywords: [one] }).success).toBe(true);
    expect(bulkKeywordsSchema.safeParse({ keywords: Array.from({ length: 501 }, () => one) }).success).toBe(false);
  });

  it("classifyKeywordSchema and group/target schemas validate shapes", () => {
    expect(classifyKeywordSchema.parse({ term: "buy shoes" }).term).toBe("buy shoes");
    expect(createKeywordGroupSchema.parse({ name: "Guides", color: "#2563eb" }).color).toBe("#2563eb");
    expect(() => createKeywordGroupSchema.parse({ name: "Guides", color: "blue" })).toThrow();
    expect(createKeywordTargetSchema.parse({ pageId: "p1" }).role).toBe("PRIMARY");
    expect(() => createKeywordTargetSchema.parse({ pageId: "p1", role: "MAIN" })).toThrow();
  });
});

describe("paginationSchema", () => {
  it("applies defaults and coerces limit", () => {
    expect(paginationSchema.parse({})).toEqual({ limit: 25, direction: "forward" });
    expect(paginationSchema.parse({ limit: "10" }).limit).toBe(10);
    expect(() => paginationSchema.parse({ limit: 500 })).toThrow();
  });
});
