import "reflect-metadata";
import { ArgumentHost, BadRequestException, ForbiddenException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { registerSchema } from "@seo/validators";
import { ZodValidationPipe, zodPipe } from "../../src/common/pipes/zod-validation.pipe.js";
import { GlobalExceptionFilter } from "../../src/common/filters/global-exception.filter.js";
import { slugify, uniqueSlug } from "../../src/common/utils/slug.js";
import { loadConfig } from "../../src/config/configuration.js";

describe("ZodValidationPipe", () => {
  it("transforms valid input through the schema (normalizes email)", () => {
    const pipe = zodPipe(registerSchema);
    const result = pipe.transform({
      email: "  USER@Example.COM ",
      password: "supersecret1",
      organizationName: "Acme",
    }) as { email: string };
    expect(result.email).toBe("user@example.com");
  });

  it("throws a BadRequest with field errors on invalid input", () => {
    const pipe = zodPipe(registerSchema);
    try {
      pipe.transform({ email: "nope", password: "short", organizationName: "Acme" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const body = (error as BadRequestException).getResponse() as { message: string; errors: Record<string, string[]> };
      expect(body.message).toBe("Validation failed");
      expect(body.errors.email).toBeDefined();
      expect(body.errors.password).toBeDefined();
    }
  });

  it("passes values through when no schema is bound (global registration)", () => {
    expect(new ZodValidationPipe().transform({ any: "thing" })).toEqual({ any: "thing" });
  });
});

describe("GlobalExceptionFilter (RFC 7807)", () => {
  function runFilter(exception: unknown) {
    const status = vi.fn().mockReturnThis();
    const json = vi.fn();
    const response = { status, json };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ url: "/api/v1/test", requestId: "req-1" }),
      }),
    } as unknown as ArgumentHost;
    new GlobalExceptionFilter().catch(exception, host);
    return { statusCode: status.mock.calls[0]?.[0] as number, body: json.mock.calls[0]?.[0] as Record<string, unknown> };
  }

  it("maps HttpException to a problem payload", () => {
    const { statusCode, body } = runFilter(new ForbiddenException("nope"));
    expect(statusCode).toBe(403);
    expect(body.type).toBe("about:blank");
    expect(body.title).toContain("nope");
  });

  it("maps unknown errors to a generic 500 without leaking details", () => {
    const { statusCode, body } = runFilter(new Error("db connection string leaked here"));
    expect(statusCode).toBe(500);
    expect(JSON.stringify(body)).not.toContain("db connection string");
  });
});

describe("slug helpers", () => {
  it("slugifies names (diacritics, punctuation, casing)", () => {
    expect(slugify("Acme Inc. — Café!")).toBe("acme-inc-cafe");
    expect(slugify("   ")).toBe("organization");
  });

  it("allocates the next free numeric suffix", async () => {
    const taken = new Set(["acme", "acme-2"]);
    await expect(uniqueSlug("acme", async (s) => taken.has(s))).resolves.toBe("acme-3");
  });
});

describe("loadConfig", () => {
  it("fails fast when DATABASE_URL is missing", () => {
    expect(() => loadConfig({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toThrow();
  });

  it("applies dev defaults for secrets outside production", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://seo:seo_dev@localhost:5432/seo",
    } as NodeJS.ProcessEnv);
    expect(config.JWT_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(config.BACKEND_PORT).toBe(4000);
  });

  it("requires secrets in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://seo:seo_dev@localhost:5432/seo",
      } as NodeJS.ProcessEnv),
    ).toThrow();
  });
});
