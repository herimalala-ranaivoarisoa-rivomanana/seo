import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaService } from "../../src/prisma/prisma.service.js";
import { AppModule } from "../../src/app.module.js";

/**
 * Phase 8 (Module 7) HTTP integration tests: QuotaGuard enforcement across
 * FREE → STARTER (402 with upgrade guidance, sandbox plan switch),
 * Recommendation Center transitions + RBAC + audit trail, notifications
 * feed/read flows, billing catalog/checkout-unconfigured boundary,
 * executive dashboard aggregation, profile update, tenant isolation.
 * Requires migrated/seeded DATABASE_URL + REDIS_URL; skipped otherwise.
 */
process.env.JWT_SECRET ??= "integration-test-secret-at-least-32-chars-long";
process.env.NODE_ENV ??= "test";
delete process.env["STRIPE_SECRET_KEY"];
delete process.env["EMAIL_WEBHOOK_URL"];

const describeDb = process.env.DATABASE_URL && process.env.REDIS_URL ? describe : describe.skip;

interface TokenPairBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string | null };
  organization: { id: string; name: string; slug: string } | null;
}

describeDb("Phase 8 Module 7 (unified SaaS: billing/quota, recommendations, notifications)", () => {
  let app: INestApplication;
  let httpServer: unknown;
  let prisma: PrismaService;
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let owner: TokenPairBody;
  let viewer: TokenPairBody;
  let outsider: TokenPairBody;
  let orgId = "";
  let outsiderOrgId = "";
  let projectId = "";
  let websiteId = "";
  let recA = "";
  let recB = "";
  let recC = "";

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

    owner = await register(`p8-owner-${suffix}@example.com`, "P8 Owner");
    orgId = owner.organization?.id as string;
    viewer = await register(`p8-viewer-${suffix}@example.com`, "P8 Viewer");
    outsider = await register(`p8-outsider-${suffix}@example.com`, "P8 Outsider");
    outsiderOrgId = outsider.organization?.id as string;

    // Viewer joins the owner org as VIEWER (seeded membership).
    const viewerRole = await prisma.base.role.findUnique({ where: { name: "VIEWER" } });
    expect(viewerRole).not.toBeNull();
    await prisma.base.organizationMember.create({
      data: { organizationId: orgId, userId: viewer.user.id, roleId: viewerRole?.id as string },
    });

    // Project + first website via API (FREE plan allows exactly 1 website).
    const projectRes = await request(httpServer)
      .post("/api/v1/projects")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: `P8 Project ${suffix}`, type: "ECOMMERCE" })
      .expect(201);
    projectId = projectRes.body.id as string;
    const siteRes = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: `https://p8-${suffix}.example.com`, name: "P8 Site" })
      .expect(201);
    websiteId = siteRes.body.id as string;

    // Seeded crawl page (200) linked to recA for the verify flow.
    const page = await prisma.base.websitePage.create({
      data: {
        organizationId: orgId, websiteId,
        url: `https://p8-${suffix}.example.com/landing`,
        statusCode: 200, depth: 1, crawledAt: new Date(),
      },
    });
    const mkRec = async (title: string, extra: Record<string, unknown>) => {
      const rec = await prisma.base.recommendation.create({
        data: {
          organizationId: orgId, projectId, websiteId,
          type: "FIX_ISSUE", title, description: `${title} description`,
          rationale: `${title} rationale`, impactScore: 70, effortScore: 30,
          priority: "HIGH", status: "PENDING",
          ...extra,
        } as never,
      });
      return rec.id;
    };
    recA = await mkRec("Fix hero heading hierarchy", { pageId: page.id });
    recB = await mkRec("Target long-tail keyword cluster", {});
    recC = await mkRec("Add FAQ schema to pricing page", {});
  });

  afterAll(async () => {
    await app?.close();
  });

  it("QuotaGuard blocks the 2nd website on FREE with 402 + upgrade guidance", async () => {
    const res = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: `https://p8-two-${suffix}.example.com`, name: "Second Site" });
    expect(res.status).toBe(402);
    expect(JSON.stringify(res.body)).toContain("QUOTA_EXCEEDED");
    expect(JSON.stringify(res.body)).toContain("websites");
    expect(JSON.stringify(res.body)).toContain("STARTER");
  });

  it("billing catalog + usage reflect FREE limits", async () => {
    const plans = await request(httpServer).get("/api/v1/billing/plans").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(plans.body.currentPlan).toBe("FREE");
    expect(plans.body.plans).toHaveLength(4);
    expect(plans.body.billingConfigured).toBe(false);
    const free = plans.body.plans.find((p: { plan: string }) => p.plan === "FREE");
    expect(free.limits.websites).toBe(1);
    expect(free.limits.scheduledReports).toBe(0);

    const usage = await request(httpServer).get("/api/v1/billing/usage").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(usage.body.plan).toBe("FREE");
    expect(usage.body.usage.websites).toMatchObject({ current: 1, limit: 1, percent: 100 });
    expect(usage.body.usage.scheduledReports).toMatchObject({ current: 0, limit: 0 });
  });

  it("checkout reports explicit unconfigured state (no fake success)", async () => {
    const res = await request(httpServer)
      .post("/api/v1/billing/checkout")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ plan: "PROFESSIONAL" })
      .expect(201);
    expect(res.body.mode).toBe("unconfigured");
    expect(res.body.url).toBeUndefined();
  });

  it("sandbox plan switch to STARTER unlocks the 2nd website + 1 scheduled report", async () => {
    const switched = await request(httpServer)
      .post("/api/v1/billing/plan")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ plan: "STARTER" })
      .expect(201);
    expect(switched.body).toMatchObject({ plan: "STARTER", mode: "sandbox-unconfigured" });

    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/websites`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ url: `https://p8-two-${suffix}.example.com`, name: "Second Site" })
      .expect(201);

    const scheduleBody = {
      name: `Weekly ${suffix}`, websiteId, frequency: "WEEKLY", formats: ["PDF"], days: 28,
    };
    await request(httpServer)
      .post(`/api/v1/projects/${projectId}/report-schedules`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send(scheduleBody)
      .expect(201);
    const blocked = await request(httpServer)
      .post(`/api/v1/projects/${projectId}/report-schedules`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ ...scheduleBody, name: `Weekly 2 ${suffix}` });
    expect(blocked.status).toBe(402);
    expect(JSON.stringify(blocked.body)).toContain("scheduledReports");
  });

  it("recommendation inbox lists + filters org-wide records", async () => {
    const res = await request(httpServer)
      .get("/api/v1/recommendations?status=PENDING")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    const ids = (res.body.items as Array<{ id: string }>).map((r) => r.id);
    expect(ids).toContain(recA);
    expect(ids).toContain(recB);
    const searched = await request(httpServer)
      .get("/api/v1/recommendations?search=hero%20heading")
      .set(orgHeaders(owner.accessToken, orgId))
      .expect(200);
    expect((searched.body.items as Array<{ id: string }>).map((r) => r.id)).toEqual([recA]);
  });

  it("workflow transitions: accept → assign → defer → complete → verify, with audit trail", async () => {
    const accepted = await request(httpServer)
      .post(`/api/v1/recommendations/${recA}/accept`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(accepted.body.status).toBe("APPROVED");

    // Invalid transition: accepting again is a 409 with guidance.
    const again = await request(httpServer)
      .post(`/api/v1/recommendations/${recA}/accept`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({});
    expect(again.status).toBe(409);

    const assigned = await request(httpServer)
      .post(`/api/v1/recommendations/${recB}/assign`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ userId: viewer.user.id })
      .expect(201);
    expect(assigned.body.assigneeId).toBe(viewer.user.id);

    const deferred = await request(httpServer)
      .post(`/api/v1/recommendations/${recB}/defer`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(deferred.body.status).toBe("DEFERRED");

    await request(httpServer)
      .post(`/api/v1/recommendations/${recA}/complete`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);

    const verified = await request(httpServer)
      .post(`/api/v1/recommendations/${recA}/verify`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(verified.body.verified).toBe(true);
    expect(verified.body.evidence).toContain("200");

    const unverified = await request(httpServer)
      .post(`/api/v1/recommendations/${recB}/verify`)
      .set(orgHeaders(owner.accessToken, orgId))
      .send({})
      .expect(201);
    expect(unverified.body.verified).toBe(false);

    const audit = await prisma.base.auditLog.findFirst({
      where: { entity: "Recommendation", entityId: recA, action: "RECOMMENDATION_ACCEPT" },
    });
    expect(audit).not.toBeNull();
  });

  it("RBAC: VIEWER can read the inbox but cannot approve", async () => {
    await request(httpServer)
      .get("/api/v1/recommendations")
      .set(orgHeaders(viewer.accessToken, orgId))
      .expect(200);
    const denied = await request(httpServer)
      .post(`/api/v1/recommendations/${recC}/accept`)
      .set(orgHeaders(viewer.accessToken, orgId))
      .send({});
    expect(denied.status).toBe(403);
  });

  it("notifications feed: broadcast + personal visibility, unread count, mark-all-read", async () => {
    await prisma.base.notification.create({
      data: {
        organizationId: orgId, type: "CRAWL_COMPLETED", title: "Crawl completed",
        message: "Seeded broadcast", data: {} as never,
      },
    });
    await prisma.base.notification.create({
      data: {
        organizationId: orgId, userId: owner.user.id, type: "AUDIT_COMPLETED",
        title: "Audit completed", message: "Seeded personal", data: {} as never,
      },
    });
    await prisma.base.notification.create({
      data: {
        organizationId: orgId, userId: viewer.user.id, type: "AUDIT_COMPLETED",
        title: "Audit completed", message: "Seeded viewer-only", data: {} as never,
      },
    });

    const list = await request(httpServer).get("/api/v1/notifications?limit=100").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    const titles = (list.body.items as Array<{ title: string }>).map((n) => n.title);
    expect(titles).toContain("Crawl completed");
    const messages = (list.body.items as Array<{ message: string }>).map((n) => n.message);
    expect(messages).not.toContain("Seeded viewer-only");

    const count = await request(httpServer).get("/api/v1/notifications/unread-count").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(count.body.unread).toBeGreaterThanOrEqual(2);

    const unreadOnly = await request(httpServer).get("/api/v1/notifications?unreadOnly=true&limit=100").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect((unreadOnly.body.items as unknown[]).length).toBeGreaterThanOrEqual(2);

    const marked = await request(httpServer).patch("/api/v1/notifications/read-all").set(orgHeaders(owner.accessToken, orgId)).send({}).expect(200);
    expect(marked.body.updated).toBeGreaterThanOrEqual(2);
    const after = await request(httpServer).get("/api/v1/notifications/unread-count").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(after.body.unread).toBe(0);

    const channels = await request(httpServer).get("/api/v1/notifications/channels").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(typeof channels.body.email.configured).toBe("boolean");
  });

  it("executive dashboard aggregates org-wide metrics with explicit sources", async () => {
    const res = await request(httpServer).get("/api/v1/dashboard/executive").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(res.body.totals.websites).toBeGreaterThanOrEqual(2);
    expect(res.body.organization.plan).toBe("STARTER");
    expect(res.body.sources).toHaveProperty("searchConsole");
    expect(res.body.sources).toHaveProperty("ga4");
    expect(typeof res.body.demo).toBe("boolean");
    expect(Array.isArray(res.body.topRecommendations)).toBe(true);
    expect(Array.isArray(res.body.recentAgentActivity)).toBe(true);
  });

  it("profile update persists the new display name", async () => {
    const res = await request(httpServer)
      .patch("/api/v1/auth/me")
      .set(orgHeaders(owner.accessToken, orgId))
      .send({ name: "P8 Owner Renamed" })
      .expect(200);
    expect(res.body.name).toBe("P8 Owner Renamed");
    const me = await request(httpServer).get("/api/v1/auth/me").set(orgHeaders(owner.accessToken, orgId)).expect(200);
    expect(me.body.name).toBe("P8 Owner Renamed");
  });

  it("tenant isolation: outsider cannot read owner recommendations", async () => {
    const res = await request(httpServer)
      .get(`/api/v1/recommendations/${recA}`)
      .set(orgHeaders(outsider.accessToken, outsiderOrgId));
    expect(res.status).toBe(404);
    const list = await request(httpServer)
      .get("/api/v1/recommendations?limit=100")
      .set(orgHeaders(outsider.accessToken, outsiderOrgId))
      .expect(200);
    const ids = (list.body.items as Array<{ id: string }>).map((r) => r.id);
    expect(ids).not.toContain(recA);
  });
});
