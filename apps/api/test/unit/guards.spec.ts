import "reflect-metadata";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { signJwt } from "@seo/crypto";
import { hasAllPermissions, RbacGuard } from "../../src/common/guards/rbac.guard.js";
import { JwtAuthGuard } from "../../src/common/guards/jwt-auth.guard.js";
import type { AppConfig } from "../../src/config/configuration.js";

const SECRET = "unit-test-secret-at-least-32-characters-long";

function fakeReflector(map: Record<string, unknown>) {
  return {
    getAllAndOverride: vi.fn((key: string) => map[key]),
  };
}

function fakeContext(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

describe("hasAllPermissions", () => {
  it("requires every permission to be granted", () => {
    expect(hasAllPermissions(["a:b", "c:d"], ["a:b"])).toBe(true);
    expect(hasAllPermissions(["a:b"], ["c:d"])).toBe(false);
    expect(hasAllPermissions([], [])).toBe(true);
  });

  it("OWNER short-circuits the check", () => {
    expect(hasAllPermissions([], ["billing:manage"], "OWNER")).toBe(true);
    expect(hasAllPermissions([], ["billing:manage"], "ADMIN")).toBe(false);
  });
});

describe("RbacGuard", () => {
  it("allows routes without required permissions", () => {
    const guard = new RbacGuard(fakeReflector({}) as never);
    expect(guard.canActivate(fakeContext({}))).toBe(true);
  });

  it("fails closed without organization context", () => {
    const guard = new RbacGuard(fakeReflector({ requirePermissions: ["member:invite"] }) as never);
    expect(() => guard.canActivate(fakeContext({}))).toThrow(ForbiddenException);
  });

  it("grants when the role holds the permission and denies otherwise", () => {
    const guard = new RbacGuard(fakeReflector({ requirePermissions: ["member:invite"] }) as never);
    const allowed = fakeContext({ organization: { id: "o1", roleName: "ADMIN", permissions: ["member:invite"] } });
    const denied = fakeContext({ organization: { id: "o1", roleName: "VIEWER", permissions: ["organization:read"] } });
    expect(guard.canActivate(allowed)).toBe(true);
    expect(() => guard.canActivate(denied)).toThrow(ForbiddenException);
  });
});

describe("JwtAuthGuard", () => {
  const config = { JWT_SECRET: SECRET } as AppConfig;

  it("skips verification on public routes", () => {
    const guard = new JwtAuthGuard(fakeReflector({ isPublic: true }) as never, config);
    expect(guard.canActivate(fakeContext({ headers: {} }))).toBe(true);
  });

  it("rejects a missing Authorization header", () => {
    const guard = new JwtAuthGuard(fakeReflector({}) as never, config);
    expect(() => guard.canActivate(fakeContext({ headers: {} }))).toThrow(UnauthorizedException);
  });

  it("accepts a valid access token and attaches the principal", () => {
    const guard = new JwtAuthGuard(fakeReflector({}) as never, config);
    const token = signJwt({ sub: "user-42", type: "access", sid: "session-1" }, SECRET, 900);
    const request: Record<string, unknown> = { headers: { authorization: `Bearer ${token}` } };
    expect(guard.canActivate(fakeContext(request))).toBe(true);
    expect(request.user).toEqual({ userId: "user-42", sessionId: "session-1" });
  });

  it("rejects refresh tokens presented as access tokens", () => {
    const guard = new JwtAuthGuard(fakeReflector({}) as never, config);
    const refresh = signJwt({ sub: "user-42", type: "refresh" }, SECRET, 900);
    expect(() =>
      guard.canActivate(fakeContext({ headers: { authorization: `Bearer ${refresh}` } })),
    ).toThrow(UnauthorizedException);
  });
});
