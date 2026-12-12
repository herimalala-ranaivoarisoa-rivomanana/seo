import { describe, expect, it } from "vitest";
import { inviteMemberSchema, paginationSchema, registerSchema } from "../src/index";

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

describe("paginationSchema", () => {
  it("applies defaults and coerces limit", () => {
    expect(paginationSchema.parse({})).toEqual({ limit: 25, direction: "forward" });
    expect(paginationSchema.parse({ limit: "10" }).limit).toBe(10);
    expect(() => paginationSchema.parse({ limit: 500 })).toThrow();
  });
});
