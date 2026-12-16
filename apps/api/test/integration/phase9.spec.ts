import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/prisma/prisma.service.js";
import { AppModule } from "../../src/app.module.js";

/**
 * Phase 9 resilience/security API checks: multi-tenant isolation on the
 * Phase 8 surfaces (billing usage, notifications, executive dashboard)
 * and graceful degradation of unconfigured externals (LLM ping → 503,
 * Stripe webhook → 503, GSC guidance stays explicitly "available").
 * Requires migrated/seeded DATABASE_URL + REDIS_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";
delete process.env["STRIPE_SECRET_KEY"];
delete process.env["STRIPE_WEBHOOK_SECRET"];
delete process.env["OPENROUTER_API_KEY"];
delete process.env["OPENAI_COMPATIBLE_API_KEY"];
delete process.env["ANTHROPIC_API_KEY"];
delete process.env["EMAIL_WEBHOOK_URL"];

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string | null };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 9 resilience & security (API)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let owner: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";

  const orgHeaders = (token: string, org: string) => ({
    authorization: `Bearer ${token}`,
    "x-organization-id": org,
  });

  const register = async (email: string, name: string) => {
    const res = await request(httpServer)
      .post("/api/v1/auth/register")
      .send({ email, password: "supersecret1", name, organizationName: `${name} Org ${suffix}` })
      .expect(201);
    return res.body as TokenPairBody;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    await app.init();
    httpServer = app.getHttpServer();
    prisma = app.get(PrismaService);

    owner = await register(`p9-owner-${suffix}@example.com`, "P9 Owner");
    orgId = owner.organization?.id as string;
    outsider = await register(`p9-outsider-${suffix}@example.com`, "P9 Outsider");
    outsiderOrgId = outsider.organization?.id as string;

    await prisma.base.notification.create({
      data: {
        organizationId: orgId,
        userId: owner.user.id,
        type: "AUDIT_COMPLETED",
        title: "Owner-only audit notification",
        message: "seeded for isolation checks",
        data: {} as never,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it("tenant isolation: foreign org header cannot read billing usage (403)", async () => {
    const res = await request(httpServer)
      .get("/api/v1/billing/usage")
      .set(orgHeaders(outsider.accessToken, orgId));
    expect(res.status).toBe(403);
    const own = await request(httpServer)
      .get("/api/v1/billing/usage")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    expect(own.body.plan).toBe("FREE");
  });

  it("tenant isolation: notifications never leak across organizations", async () => {
    const foreign = await request(httpServer)
      .get("/api/v1/notifications?limit=100")
      .set(orgHeaders(outsider.accessToken, orgId));
    expect(foreign.status).toBe(403);

    const own = await request(httpServer)
      .get("/api/v1/notifications?limit=100")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    const titles = (own.body.items as Array<{ title: string }>).map((n) => n.title);
    expect(titles).not.toContain("Owner-only audit notification");

    const ownerList = await request(httpServer)
      .get("/api/v1/notifications?limit=100")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect((ownerList.body.items as Array<{ title: string }>).map((n) => n.title)).toContain("Owner-only audit notification");
  });

  it("tenant isolation: executive dashboard is scoped to the caller's organization", async () => {
    const res = await request(httpServer)
      .get("/api/v1/dashboard/executive")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    // Fresh outsider org: unconfigured sources are labeled, nothing fabricated.
    expect(res.body.demo).toBe(true);
    expect(res.body.sources.searchConsole.synced).toBe(false);
    expect(res.body.sources.ga4.synced).toBe(false);
    expect(res.body.totals.websites).toBe(0);
  });

  it("graceful degradation: LLM ping without credentials fails explicitly (503, no fabrication)", async () => {
    const res = await request(httpServer)
      .post("/api/v1/llm/ping")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ provider: "OPENROUTER" });
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).toContain("not configured");
  });

  it("graceful degradation: Stripe webhook without secret is rejected (503)", async () => {
    const res = await request(httpServer)
      .post("/api/v1/billing/webhook")
      .send({ type: "checkout.session.completed", data: { object: {} } });
    expect(res.status).toBe(503);
  });

  it("GSC/GA4 guidance reports available connectors (post-Phase-8 quick fix)", async () => {
    const res = await request(httpServer)
      .get("/api/v1/integrations/guidance")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const guidance = res.body as Array<{ type: string; status: string }>;
    expect(guidance.find((g) => g.type === "GSC")?.status).toBe("available");
    expect(guidance.find((g) => g.type === "GA4")?.status).toBe("available");
  });
});
