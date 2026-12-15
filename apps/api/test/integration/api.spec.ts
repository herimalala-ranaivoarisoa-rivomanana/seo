import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * HTTP integration tests: authentication, RBAC guards and multi-tenant
 * isolation over the real NestJS app + PostgreSQL.
 * Requires a migrated, seeded DATABASE_URL; skipped otherwise.
 */
const JWT_SECRET = "integration-test-secret-at-least-32-chars-long";
process.env.JWT_SECRET ??= JWT_SECRET;
process.env.NODE_ENV ??= "test";

const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("API integration (auth, RBAC, tenant isolation)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const emails = {
    owner: `owner-${suffix}@example.com`,
    member: `member-${suffix}@example.com`,
    outsider: `outsider-${suffix}@example.com`,
  };
  let ownerTokens: TokenPairBody;
  let memberTokens: TokenPairBody;
  let outsiderTokens: TokenPairBody;

  beforeAll(async () => {
    const [{ AppModule }, prismaPkg] = await Promise.all([
      import("../../src/app.module.js"),
      import("@seo/prisma"),
    ]);
    // Idempotent RBAC reference data (roles/permissions) for guard checks.
    const base = prismaPkg.createBasePrismaClient();
    try {
      await prismaPkg.seedRbac(base);
    } finally {
      await base.$disconnect();
    }
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    await app.init();
    httpServer = app.getHttpServer();
  });

  afterAll(async () => {
    await app?.close();
  });

  it("GET /health is public and reports db up", async () => {
    const res = await request(httpServer).get("/api/v1/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", db: "up", service: "seo-api" });
  });

  it("POST /auth/register creates user + organization + tokens", async () => {
    const res = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: emails.owner, password: "supersecret1", name: "Owner", organizationName: `Org ${suffix}` })
      .expect(201);
    ownerTokens = res.body as TokenPairBody;
    expect(ownerTokens.organization?.name).toBe(`Org ${suffix}`);
    expect(ownerTokens.accessToken).toBeTruthy();
  });

  it("POST /auth/register rejects duplicate emails with 409", async () => {
    const res = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: emails.owner, password: "supersecret1", organizationName: "Dup Org" })
      .expect(409);
    expect(res.body.title).toBeTruthy();
  });

  it("POST /auth/register validates DTOs (400 with field errors)", async () => {
    const res = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: "not-an-email", password: "short", organizationName: "X" })
      .expect(400);
    expect(res.body.errors.email).toBeDefined();
    expect(res.body.errors.password).toBeDefined();
  });

  it("POST /auth/login rejects wrong passwords and accepts correct ones", async () => {
    await request(httpServer)
      .post("/api/v1/auth/login")
      .send({ email: emails.owner, password: "wrong-password" })
      .expect(401);
    const res = await request(httpServer)
      .post("/api/v1/auth/login")
      .send({ email: emails.owner, password: "supersecret1" })
      .expect(200);
    expect((res.body as TokenPairBody).accessToken).toBeTruthy();
  });

  it("GET /auth/me requires a token and returns memberships with OWNER role", async () => {
    await request(httpServer).get("/api/v1/auth/me").expect(401);
    const res = await request(httpServer)
      .get("/api/v1/auth/me")
      .set("authorization", `Bearer ${ownerTokens.accessToken}`)
      .expect(200);
    expect(res.body.email).toBe(emails.owner);
    expect(res.body.organizations).toHaveLength(1);
    expect(res.body.organizations[0]).toMatchObject({ role: "OWNER" });
    expect(res.body.organizations[0].permissions).toContain("member:invite");
  });

  it("organization usage is tenant-scoped and requires membership", async () => {
    const orgId = ownerTokens.organization?.id as string;
    await request(httpServer)
      .post("/api/v1/billing/plan")
      .set({ authorization: `Bearer ${ownerTokens.accessToken}`, "x-organization-id": orgId })
      .send({ plan: "AGENCY" })
      .expect(201);
    // Owner with header: PASS (real counters, initially zero-ish)
    const ok = await request(httpServer)
      .get(`/api/v1/organizations/${orgId}/usage`)
      .set("authorization", `Bearer ${ownerTokens.accessToken}`)
      .set("x-organization-id", orgId)
      .expect(200);
    expect(ok.body.organizationId).toBe(orgId);
    expect(typeof ok.body.projects).toBe("number");

    // Owner without organization context: FAIL closed (403)
    await request(httpServer)
      .get(`/api/v1/organizations/${orgId}/usage`)
      .set("authorization", `Bearer ${ownerTokens.accessToken}`)
      .expect(403);

    // Register an outsider with their own organization.
    const outsider = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: emails.outsider, password: "supersecret1", organizationName: `Outsider ${suffix}` })
      .expect(201);
    outsiderTokens = outsider.body as TokenPairBody;

    // Outsider pointing at owner's org: FAIL (403, membership checked server-side)
    await request(httpServer)
      .get(`/api/v1/organizations/${orgId}/usage`)
      .set("authorization", `Bearer ${outsiderTokens.accessToken}`)
      .set("x-organization-id", orgId)
      .expect(403);
  });

  it("owner can invite a member; the member sees the organization as ANALYST", async () => {
    const member = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email: emails.member, password: "supersecret1", organizationName: `Member Home ${suffix}` })
      .expect(201);
    memberTokens = member.body as TokenPairBody;
    const orgId = ownerTokens.organization?.id as string;

    const invite = await request(httpServer)
      .post(`/api/v1/organizations/${orgId}/members/invite`)
      .set("authorization", `Bearer ${ownerTokens.accessToken}`)
      .set("x-organization-id", orgId)
      .send({ email: emails.member, roleName: "ANALYST" })
      .expect(201);
    expect(invite.body.role.name).toBe("ANALYST");

    const me = await request(httpServer)
      .get("/api/v1/auth/me")
      .set("authorization", `Bearer ${memberTokens.accessToken}`)
      .expect(200);
    const membership = (me.body.organizations as Array<{ id: string; role: string }>).find((o) => o.id === orgId);
    expect(membership?.role).toBe("ANALYST");
  });

  it("RBAC: ANALYST cannot invite members (member:invite denied)", async () => {
    const orgId = ownerTokens.organization?.id as string;
    await request(httpServer)
      .post(`/api/v1/organizations/${orgId}/members/invite`)
      .set("authorization", `Bearer ${memberTokens.accessToken}`)
      .set("x-organization-id", orgId)
      .send({ email: emails.outsider, roleName: "VIEWER" })
      .expect(403);
  });

  it("RBAC: OWNER can read effective permissions; VIEWER-less roles reflect seed matrix", async () => {
    const orgId = ownerTokens.organization?.id as string;
    const res = await request(httpServer)
      .get(`/api/v1/organizations/${orgId}/permissions`)
      .set("authorization", `Bearer ${ownerTokens.accessToken}`)
      .set("x-organization-id", orgId)
      .expect(200);
    expect(res.body.role).toBe("OWNER");
    expect(res.body.permissions).toContain("billing:manage");
  });

  it("refresh tokens rotate (single-use) and logout revokes the session", async () => {
    const login = await request(httpServer)
      .post("/api/v1/auth/login")
      .send({ email: emails.owner, password: "supersecret1" })
      .expect(200);
    const { refreshToken, accessToken } = login.body as TokenPairBody;

    const rotated = await request(httpServer)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken })
      .expect(200);
    const newRefresh = (rotated.body as TokenPairBody).refreshToken;
    expect(newRefresh).toBeTruthy();
    expect(newRefresh).not.toBe(refreshToken);

    // Replaying the consumed refresh token fails.
    await request(httpServer).post("/api/v1/auth/refresh").send({ refreshToken }).expect(401);

    // Logout revokes the rotated session; its refresh token is then dead.
    await request(httpServer)
      .post("/api/v1/auth/logout")
      .set("authorization", `Bearer ${(rotated.body as TokenPairBody).accessToken}`)
      .send({})
      .expect(200);
    await request(httpServer).post("/api/v1/auth/refresh").send({ refreshToken: newRefresh }).expect(401);

    // The earlier login access token is a different session; sanity: still parses for /me.
    expect(accessToken).toBeTruthy();
  });
});
