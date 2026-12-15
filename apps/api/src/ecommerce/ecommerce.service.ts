import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { classifyPageType } from "../common/seo/page-classifier.js";
import { extractStructuredFlags, EMPTY_STRUCTURED_FLAGS } from "../common/seo/structured-flags.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  ECOMMERCE_ISSUE_TYPES,
  evaluateCatalogItem,
  evaluateEcommercePage,
  titleSimilarity,
  SIMILAR_PRODUCT_THRESHOLD,
  type EcommerceIssueDraft,
} from "./ecommerce.rules.js";

/**
 * E-commerce SEO engine (Module 3): page-type classification persisted on
 * WebsitePage, tailored per-type audits, parameterized-URL and
 * similar-product detection, and the Product SEO optimizer over imported
 * catalog items (issues + a Recommendation per analysis).
 */
@Injectable()
export class EcommerceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  /** Classifies every page and persists changed pageTypes. Returns classified rows. */
  private async classifyPages(organizationId: string, actorId: string, websiteId: string) {
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: { id: true, url: true, title: true, h1: true, pageType: true },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: 5_000,
      }),
    );
    const classified = pages.map((page) => ({
      ...page,
      classification: classifyPageType(page),
    }));
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      for (const page of classified) {
        if (page.pageType !== page.classification.pageType) {
          await this.prisma.tenant.websitePage.update({
            where: { id: page.id },
            data: { pageType: page.classification.pageType },
          }).catch(() => undefined);
        }
      }
    });
    return classified.map((page) => ({ ...page, pageType: page.classification.pageType }));
  }

  private async flagsByPage(organizationId: string, actorId: string, websiteId: string) {
    const analyses = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.structuredDataAnalysis.findMany({
        where: { websiteId },
        select: { pageId: true, schemas: true },
        take: 5_000,
      }),
    );
    const map = new Map<string, ReturnType<typeof extractStructuredFlags>>();
    for (const analysis of analyses) map.set(analysis.pageId, extractStructuredFlags(analysis.schemas));
    return map;
  }

  /** Catalog items of integrations mapped to this website, keyed by URL. */
  private async catalogByUrl(organizationId: string, actorId: string, websiteId: string) {
    const integrations = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.integration.findMany({
        where: { deletedAt: null },
        select: { id: true, config: true },
      }),
    );
    const mappedIds = integrations
      .filter((i) => (i.config as Record<string, unknown> | null)?.["websiteId"] === websiteId)
      .map((i) => i.id);
    const byUrl = new Map<string, { available: boolean }>();
    if (mappedIds.length > 0) {
      const items = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.catalogItem.findMany({
          where: { integrationId: { in: mappedIds }, url: { not: null } },
          select: { url: true, available: true },
          take: 5_000,
        }),
      );
      for (const item of items) if (item.url) byUrl.set(item.url, { available: item.available });
    }
    return byUrl;
  }

  /** Live overview: stored pageType distribution (or unclassified notice). */
  async overview(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const grouped = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.groupBy({
        by: ["pageType"],
        where: { websiteId },
        _count: { pageType: true },
      }),
    );
    const byType: Record<string, number> = {};
    let total = 0;
    for (const row of grouped) {
      byType[row.pageType] = row._count.pageType;
      total += row._count.pageType;
    }
    const classified = total > 0 && (byType["UNKNOWN"] ?? 0) < total;
    return { websiteId, totalPages: total, classified, byType };
  }

  /** Runs the tailored e-commerce audit and persists EC_* issues. */
  async runAudit(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const pages = await this.classifyPages(organizationId, actorId, websiteId);
    const fullPages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: {
          id: true, url: true, depth: true, statusCode: true, title: true, wordCount: true,
          canonicalUrl: true, metaRobots: true, xRobotsTag: true, inboundLinks: true,
        },
        take: 5_000,
      }),
    );
    const typeById = new Map(pages.map((p) => [p.id, p.pageType]));
    const flags = await this.flagsByPage(organizationId, actorId, websiteId);
    const catalog = await this.catalogByUrl(organizationId, actorId, websiteId);

    const drafts: Array<{ pageId: string | null; draft: EcommerceIssueDraft }> = [];
    for (const page of fullPages) {
      const issues = evaluateEcommercePage({
        pageId: page.id,
        url: page.url,
        pageType: typeById.get(page.id) ?? "UNKNOWN",
        title: page.title,
        wordCount: page.wordCount,
        depth: page.depth,
        statusCode: page.statusCode,
        canonicalUrl: page.canonicalUrl,
        metaRobots: page.metaRobots,
        xRobotsTag: page.xRobotsTag,
        flags: flags.get(page.id) ?? EMPTY_STRUCTURED_FLAGS,
        catalogAvailable: catalog.get(page.url)?.available ?? null,
      });
      for (const draft of issues) drafts.push({ pageId: page.id, draft });
    }

    // Parameterized URL proliferation: same pathname with many query variants.
    const byPathname = new Map<string, string[]>();
    const pageIdByPathname = new Map<string, string>();
    for (const page of fullPages) {
      let pathname = page.url;
      try {
        pathname = new URL(page.url).pathname;
      } catch {
        continue;
      }
      const list = byPathname.get(pathname) ?? [];
      list.push(page.url);
      byPathname.set(pathname, list);
      if (!pageIdByPathname.has(pathname)) pageIdByPathname.set(pathname, page.id);
    }
    for (const [pathname, urls] of byPathname) {
      if (urls.length > 5) {
        drafts.push({
          pageId: pageIdByPathname.get(pathname) ?? null,
          draft: {
            type: "EC_PARAMETERIZED_URLS",
            category: "TECHNICAL",
            severity: "LOW",
            title: `Parameterized URL proliferation on ${pathname} (${urls.length} variants)`,
            description:
              "Many URL variants of one path exist (query parameters). Without canonical discipline these split signals and waste crawl budget.",
            technicalProof: { pathname, variantCount: urls.length, sampleUrls: urls.slice(0, 5) },
            solution: "Canonicalize variants to the clean URL (or noindex faceted variants) and link only the canonical form internally.",
            effort: "MEDIUM",
          },
        });
      }
    }

    const issuesCreated = await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.seoIssue.deleteMany({
        where: { websiteId, status: "OPEN", type: { in: [...ECOMMERCE_ISSUE_TYPES] } },
      });
      if (drafts.length === 0) return 0;
      const created = await this.prisma.tenant.seoIssue.createMany({
        data: drafts.map(({ pageId, draft }) => ({
          organizationId,
          websiteId,
          ...(pageId ? { pageId } : {}),
          type: draft.type,
          category: draft.category,
          severity: draft.severity,
          title: draft.title,
          description: draft.description,
          technicalProof: draft.technicalProof,
          solution: draft.solution,
          ...(draft.impact ? { impact: draft.impact } : {}),
          ...(draft.effort ? { effort: draft.effort } : {}),
        })),
        skipDuplicates: true,
      });
      return created.count;
    });

    const byType: Record<string, number> = {};
    for (const page of pages) byType[page.pageType] = (byType[page.pageType] ?? 0) + 1;
    return { websiteId, pagesByType: byType, issuesCreated };
  }

  /**
   * Product SEO optimizer for one catalog item: computes EC_PRODUCT_* drafts
   * (title/meta/description/price/availability/images/variants/schema/reviews)
   * and similar-product warnings. With `persist`, writes SeoIssue rows and a
   * Recommendation (OPTIMIZE_PAGE) linked to the matched page.
   */
  async optimizeCatalogItem(organizationId: string, actorId: string, itemId: string, persist: boolean) {
    const item = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.catalogItem.findFirst({
        where: { id: itemId },
        include: { integration: { select: { id: true, config: true } } },
      }),
    );
    if (!item) throw new NotFoundException("Catalog item not found");

    const page = item.url
      ? await this.prisma.withOrganization(organizationId, actorId, async () =>
          this.prisma.tenant.websitePage.findFirst({ where: { url: item.url as string }, select: { id: true, websiteId: true } }),
        )
      : null;
    const flags = page
      ? ((
          await this.prisma.withOrganization(organizationId, actorId, async () =>
            this.prisma.tenant.structuredDataAnalysis.findFirst({ where: { pageId: page.id }, select: { schemas: true } }),
          )
        ) ? extractStructuredFlags(
            (await this.prisma.withOrganization(organizationId, actorId, async () =>
              this.prisma.tenant.structuredDataAnalysis.findFirst({ where: { pageId: page.id }, select: { schemas: true } }),
            ))?.schemas,
          )
        : EMPTY_STRUCTURED_FLAGS)
      : EMPTY_STRUCTURED_FLAGS;

    const drafts = evaluateCatalogItem(
      {
        kind: item.kind,
        title: item.title,
        description: item.description,
        seoTitle: item.seoTitle,
        seoDescription: item.seoDescription,
        price: item.price,
        available: item.available,
        imageUrl: item.imageUrl,
        imageAlt: item.imageAlt,
        raw: (item.raw ?? {}) as Record<string, unknown>,
      },
      flags,
      page !== null,
    );

    // Similar products within the same integration catalog.
    const siblings = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.catalogItem.findMany({
        where: { integrationId: item.integrationId, kind: "PRODUCT" },
        select: { id: true, title: true, externalId: true },
        take: 500,
      }),
    );
    for (const sibling of siblings) {
      if (sibling.id === item.id) continue;
      const similarity = titleSimilarity(item.title, sibling.title);
      if (similarity >= SIMILAR_PRODUCT_THRESHOLD) {
        drafts.push({
          type: "EC_SIMILAR_PRODUCTS",
          category: "TECHNICAL",
          severity: "LOW",
          title: `Very similar product title: “${sibling.title}”`,
          description: `“${item.title}” and “${sibling.title}” are ${Math.round(similarity * 100)}% similar by token overlap. Near-identical listings split signals and confuse shoppers — differentiate titles/descriptions or consolidate.`,
          technicalProof: { title: item.title, similarTitle: sibling.title, similarity: Number(similarity.toFixed(2)) },
          solution: "Differentiate the distinguishing attribute (size, capacity, edition) in both titles, or merge duplicates with a redirect.",
          effort: "LOW",
        });
      }
    }

    if (!persist) return { item, issues: drafts, recommendation: null };

    const websiteId =
      page?.websiteId ??
      (typeof item.integration.config === "object" && item.integration.config !== null
        ? ((item.integration.config as Record<string, unknown>)["websiteId"] as string | undefined)
        : undefined);
    if (!websiteId) {
      throw new BadRequestException(
        "Cannot persist issues: this catalog item is not mapped to a website (connect the integration with a websiteId or sync product pages first)",
      );
    }

    const highCount = drafts.filter((d) => d.severity === "HIGH" || d.severity === "CRITICAL").length;
    const persisted = await this.prisma.withOrganization(organizationId, actorId, async () => {
      if (page) {
        await this.prisma.tenant.seoIssue.deleteMany({
          where: { websiteId, pageId: page.id, status: "OPEN", type: { in: [...ECOMMERCE_ISSUE_TYPES] } },
        });
      }
      if (drafts.length > 0) {
        await this.prisma.tenant.seoIssue.createMany({
          data: drafts.map((draft) => ({
            organizationId,
            websiteId,
            ...(page ? { pageId: page.id } : {}),
            type: draft.type,
            category: draft.category,
            severity: draft.severity,
            title: draft.title,
            description: draft.description,
            technicalProof: draft.technicalProof,
            solution: draft.solution,
            ...(draft.impact ? { impact: draft.impact } : {}),
            ...(draft.effort ? { effort: draft.effort } : {}),
          })),
          skipDuplicates: true,
        });
      }
      const recommendation = await this.prisma.tenant.recommendation.create({
        data: {
          organizationId,
          websiteId,
          ...(page ? { pageId: page.id } : {}),
          type: "OPTIMIZE_PAGE",
          title: `Optimize product: ${item.title}`,
          description: drafts.map((d) => d.title).join("; ") || "No product SEO issues detected.",
          rationale: drafts.map((d) => d.description).join(" ") || "Catalog fields and live schema look complete.",
          impactScore: Math.min(100, highCount * 25 + drafts.length * 5),
          effortScore: Math.min(100, drafts.length * 10),
          priority: highCount > 0 ? "HIGH" : drafts.length > 0 ? "MEDIUM" : "LOW",
          status: "PENDING",
          assigneeId: actorId,
        },
      });
      return recommendation;
    });
    return { item, issues: drafts, recommendation: persisted };
  }
}
