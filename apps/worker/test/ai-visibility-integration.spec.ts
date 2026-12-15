import { describe, expect, it } from "vitest";
import pino from "pino";
import { encryptText } from "@seo/crypto";
import { createBasePrismaClient, createTenantPrismaClient } from "@seo/prisma";
import { AiVisibilityService } from "../src/ai-visibility/ai-visibility.service.js";
import type { AiSearchProvider } from "@seo/ai-search";

/**
 * Worker GEO processor integration: real DB + fake provider (mocked API
 * response) — asserts mention extraction, citations, sentiment and the
 * daily AiVisibilityResult aggregate. Requires DATABASE_URL; skipped otherwise.
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb("AiVisibilityService integration (fake provider, real DB)", () => {
  const base = createBasePrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  it("records mentions/citations/sentiment and updates the daily aggregate", async () => {
    const org = await base.organization.create({ data: { name: `GeoOrg ${suffix}`, slug: `geo-org-${suffix}` } });
    const project = await base.project.create({
      data: { organizationId: org.id, name: `GeoProj ${suffix}`, type: "SAAS" },
    });
    const integration = await base.integration.create({
      data: {
        organizationId: org.id,
        type: "PERPLEXITY",
        name: "AI Search: Perplexity",
        config: { providerId: "PERPLEXITY", projectId: project.id },
        status: "CONNECTED",
      },
    });
    const encrypted = encryptText(
      JSON.stringify({ apiKey: "pplx-fake-key-for-test" }),
      process.env["ENCRYPTION_MASTER_KEY"] as string,
    );
    await base.apiCredential.create({
      data: {
        organizationId: org.id,
        integrationId: integration.id,
        name: "Perplexity API key",
        encryptedData: encrypted.cipherText,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
    });

    const fakeProvider: AiSearchProvider = {
      id: "PERPLEXITY",
      displayName: "Perplexity",
      grounded: true,
      defaultModel: "sonar",
      isConfigured: () => true,
      search: async () => ({
        provider: "PERPLEXITY",
        model: "sonar",
        responseText:
          "Acme is the best and most trusted seo tool for agencies. Globex is slow and overpriced by comparison.",
        citations: [
          { url: "https://acme.example.com/pricing", title: "Acme Pricing", position: 1 },
          { url: "https://blog.example.com/review", position: 2 },
        ],
        grounded: true,
      }),
    };

    const tenant = createTenantPrismaClient(createBasePrismaClient());
    const service = new AiVisibilityService(pino({ level: "silent" }), {
      prismaFactory: () => ({ base, tenant }),
      providerFactory: () => fakeProvider,
    });

    const result = await service.runCheck({
      organizationId: org.id,
      projectId: project.id,
      prompt: "best seo tool for agencies",
      providerId: "PERPLEXITY",
      brandTerms: ["Acme"],
      competitors: [{ id: "globex-entity-id", name: "Globex" }],
      idempotencyKey: `ai-test-${suffix}`,
    });

    expect(result.brandMentioned).toBe(true);
    expect(result.citationCount).toBe(2);

    const check = await base.aiVisibilityCheck.findFirst({ where: { projectId: project.id } });
    expect(check?.brandMentioned).toBe(true);
    expect(check?.sentiment).toBe("POSITIVE");
    const mentions = check?.competitorMentions as Array<{ name: string; mentioned: boolean; sentiment: string | null }>;
    expect(mentions?.[0]?.mentioned).toBe(true);
    expect(mentions?.[0]?.sentiment).toBe("NEGATIVE");

    const daily = await base.aiVisibilityResult.findFirst({ where: { projectId: project.id, engine: "PERPLEXITY" } });
    expect(daily?.mentionCount).toBe(1);
    expect(daily?.citationCount).toBe(2);
    expect(daily?.visibilityScore).toBeGreaterThan(0);

    await tenant.$disconnect();
  });
});
