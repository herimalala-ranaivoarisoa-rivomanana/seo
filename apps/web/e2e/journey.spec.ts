import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 9 E2E journey (SPEC.md §6): registration + organization (OWNER) →
 * ECOMMERCE + LOCAL projects with a website → crawl completion with pages
 * in the UI → technical audit with an inspectable issue → Recommendation
 * Center approval with status transition + audit log → HITL approval gate
 * on a workflow paused at an APPROVAL node.
 *
 * Runs as ONE serial flow in a single browser context (session persists
 * across steps). The crawl targets https://example.com (public,
 * robots-permitting, SSRF-safe).
 */
test.describe("SPEC §6 user journey", () => {
  const suffix = `${Date.now()}`;
  const email = `e2e-${suffix}@example.com`;
  const password = "supersecret1";
  let projectId = "";
  let websiteId = "";
  let orgId = "";
  let recommendationId = "";

  async function apiGet(page: Page, path: string): Promise<{ status: number; body: never }> {
    const result = await page.evaluate(async (p) => {
      const token = window.localStorage.getItem("seo.accessToken");
      const org = window.localStorage.getItem("seo.organizationId");
      const res = await fetch(`http://localhost:4000/api/v1${p}`, {
        headers: {
          authorization: `Bearer ${token}`,
          "x-organization-id": org ?? "",
        },
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    }, path);
    const raw = result.body as unknown;
    const normalized = Array.isArray(raw)
      ? { items: raw }
      : ((raw as { data?: { items?: unknown[] } })?.data?.items
          ? { items: (raw as { data: { items: unknown[] } }).data.items }
          : raw);
    return { status: result.status, body: normalized as never };
  }

  test("full journey: register → projects+website → crawl → audit → recommendation → HITL", async ({ page }) => {
    await test.step("1) registration creates user + organization (OWNER) and lands on the Executive Dashboard", async () => {
      await page.goto("/register");
      await page.fill("#name", "E2E Owner");
      await page.fill("#email", email);
      await page.fill("#password", password);
      await page.fill("#organizationName", `E2E Org ${suffix}`);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
      await expect(page.getByRole("heading", { name: "Executive Dashboard" })).toBeVisible();
      orgId = (await page.evaluate(() => window.localStorage.getItem("seo.organizationId"))) ?? "";
      expect(orgId.length).toBeGreaterThan(0);
    });

    await test.step("2) creates ECOMMERCE + LOCAL projects and adds a website", async () => {
      await page.goto("/projects");
      await page.fill("#project-name", `E2E Store ${suffix}`);
      await page.selectOption("#project-type", "ECOMMERCE");
      await page.getByRole("button", { name: "Create project" }).click();
      await expect(page.getByText(`E2E Store ${suffix}`)).toBeVisible({ timeout: 20_000 });

      const projects = await apiGet(page, "/projects");
      const mine = (projects.body as unknown as { items?: Array<{ id: string; name: string }> }).items?.find((p) =>
        p.name.includes("E2E Store"),
      );
      expect(mine).toBeTruthy();
      projectId = mine?.id as string;

      await page.goto(`/projects/${projectId}`);
      await page.fill("#website-url", "https://example.com");
      await page.fill("#website-name", "E2E Example Site");
      await page.getByRole("button", { name: "Add website" }).click();
      await expect(page.getByText("E2E Example Site")).toBeVisible({ timeout: 20_000 });

      const sites = await apiGet(page, `/projects/${projectId}/websites`);
      const siteList = (sites.body as unknown as { items?: Array<{ id: string; url: string }> }).items ?? (sites.body as unknown as Array<{ id: string; url: string }>);
      const site = (Array.isArray(siteList) ? siteList : []).find((w) => w.url.includes("example.com"));
      expect(site).toBeTruthy();
      websiteId = site?.id as string;

      await page.goto("/projects");
      await page.fill("#project-name", `E2E Local Biz ${suffix}`);
      await page.selectOption("#project-type", "LOCAL");
      await page.getByRole("button", { name: "Create project" }).click();
      await expect(page.getByText(`E2E Local Biz ${suffix}`)).toBeVisible({ timeout: 20_000 });
    });

    await test.step("3+4) crawl completes with pages in UI, then technical audit surfaces an inspectable issue", async () => {
      await page.goto(`/projects/${projectId}/websites/${websiteId}/technical`);
      await page.getByRole("button", { name: "Start crawl" }).click();

      const deadline = Date.now() + 150_000;
      let completed = false;
      while (Date.now() < deadline) {
        const sessions = await apiGet(page, `/websites/${websiteId}/crawl/sessions`);
        const list = (sessions.body as unknown as { items?: Array<{ status: string }> }).items ?? [];
        if (list.some((s) => s.status === "COMPLETED")) {
          completed = true;
          break;
        }
        await page.waitForTimeout(3_000);
      }
      expect(completed, "crawl session reached COMPLETED").toBe(true);

      const pages = await apiGet(page, `/websites/${websiteId}/pages?limit=10`);
      const pageItems = (pages.body as unknown as { items?: Array<{ url: string }> }).items ?? [];
      expect(pageItems.length).toBeGreaterThanOrEqual(1);

      await page.goto(`/projects/${projectId}/websites/${websiteId}/crawl`);
      await expect(page.getByText("example.com").first()).toBeVisible({ timeout: 20_000 });

      await page.goto(`/projects/${projectId}/websites/${websiteId}/technical`);
      await page.getByRole("button", { name: "Run technical audit" }).click();

      // Poll the API until the audit snapshot exists (score persisted).
      const auditDeadline = Date.now() + 90_000;
      let audited = false;
      while (Date.now() < auditDeadline) {
        const latest = await apiGet(page, `/websites/${websiteId}/audit/latest`);
        const body = latest.body as unknown as { id?: string } | null;
        if (latest.status === 200 && body && body.id) {
          audited = true;
          break;
        }
        await page.waitForTimeout(3_000);
      }
      expect(audited, "technical audit persisted a SeoAudit").toBe(true);
      await expect(page.getByText("/100").first()).toBeVisible({ timeout: 20_000 });

      // Inspect issues (proof + solution) on the dedicated issues page.
      await page.getByRole("link", { name: "Inspect →" }).first().click();
      await expect(page.getByText(/meta description/i).first()).toBeVisible({ timeout: 30_000 });
    });

    await test.step("5) recommendation approval transitions status and writes the audit log", async () => {
      recommendationId = `e2erec${suffix}`;
      const sql = `INSERT INTO recommendations
        (id, "organizationId", "projectId", "websiteId", type, title, description, rationale, "impactScore", "effortScore", priority, status, "createdAt", "updatedAt")
        VALUES ('${recommendationId}', '${orgId}', '${projectId}', '${websiteId}', 'FIX_ISSUE',
          'E2E: fix example.com meta description', 'E2E seeded recommendation description',
          'Seeded by the Playwright journey for the approval flow.', 80, 20, 'HIGH', 'PENDING', now(), now());`;
      // SQL via stdin: avoids shell quote-stripping of camelCase identifiers.
      execSync("docker compose exec -T postgres psql -U seo -d seo", {
        cwd: "/home/rivomanana/seo",
        input: sql,
        stdio: ["pipe", "pipe", "pipe"],
      });

      await page.goto("/recommendations");
      await expect(page.getByText("E2E: fix example.com meta description")).toBeVisible({ timeout: 20_000 });
      await page.getByRole("button", { name: "Accept" }).first().click();
      await expect(page.getByText("APPROVED").first()).toBeVisible({ timeout: 20_000 });

      const detail = await apiGet(page, `/recommendations/${recommendationId}`);
      const trail = (detail.body as unknown as { auditTrail?: Array<{ action: string }> }).auditTrail ?? [];
      expect(trail.some((entry) => entry.action === "RECOMMENDATION_ACCEPT")).toBe(true);
    });

    await test.step("6) HITL gate: workflow pauses at APPROVAL and resumes after human approval", async () => {
      await page.goto(`/projects/${projectId}/ai-automation/workflows`);
      await page.getByPlaceholder("Workflow name").fill(`E2E HITL ${suffix}`);
      await page.locator("textarea").first().fill(
        JSON.stringify(
          {
            startNodeId: "tools",
            nodes: [
              { id: "tools", kind: "MCP_TOOL", label: "Broken links", toolName: "get_broken_links", toolInput: { websiteId }, next: "gate" },
              {
                id: "gate", kind: "APPROVAL", label: "E2E approval gate",
                config: { before: { note: "before" }, after: { note: "after" } },
                next: "done",
              },
              { id: "done", kind: "DELAY", label: "End", config: { seconds: 0 } },
            ],
          },
          null,
          2,
        ),
      );
      await page.getByRole("button", { name: "Create workflow (DRAFT)" }).click();
      await expect(page.getByText(`E2E HITL ${suffix}`)).toBeVisible({ timeout: 20_000 });

      const row = page.locator("li", { hasText: `E2E HITL ${suffix}` });
      await row.getByRole("button", { name: "Activate" }).click();
      // The website picker is the select that contains our website option
      // (the layout's organization switcher is another select before it).
      await page
        .locator("select")
        .filter({ has: page.locator(`option[value="${websiteId}"]`) })
        .first()
        .selectOption(websiteId);
      await row.getByRole("button", { name: "Execute" }).click();

      // Poll the API until the worker pauses the execution at the gate,
      // then reload so the approvals queue (no auto-poll) shows the card.
      const approvalDeadline = Date.now() + 90_000;
      let approvalPending = false;
      while (Date.now() < approvalDeadline) {
        const res = await apiGet(page, "/workflow-approvals?status=PENDING");
        const items = (res.body as unknown as { items?: unknown[] }).items ?? (res.body as unknown as unknown[]);
        if (Array.isArray(items) && items.length > 0) {
          approvalPending = true;
          break;
        }
        await page.waitForTimeout(3_000);
      }
      expect(approvalPending, "workflow paused with a pending approval").toBe(true);
      await page.reload();
      await expect(page.getByRole("button", { name: "Approve & apply" })).toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Approve & apply" }).click();

      const deadline = Date.now() + 120_000;
      let done = false;
      while (Date.now() < deadline) {
        const res = await apiGet(page, `/workflow-executions?projectId=${projectId}&limit=50`);
        const items = (res.body as unknown as { items?: Array<{ status: string }> }).items ?? [];
        if (items.some((e) => e.status === "COMPLETED")) {
          done = true;
          break;
        }
        await page.waitForTimeout(3_000);
      }
      expect(done, "workflow execution COMPLETED after approval").toBe(true);
      await page.reload();
      await expect(page.getByText("COMPLETED").first()).toBeVisible({ timeout: 20_000 });
    });
  });
});
