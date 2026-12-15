import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type {
  CreateCompetitorInput,
  UpdateCompetitorInput,
} from "@seo/validators";
import { classifyPageType } from "../common/seo/page-classifier.js";
import { CrawlingService } from "../crawling/crawling.service.js";
import { PrismaService } from "../prisma/prisma.service.js";

/** Normalizes a competitor domain/URL into an origin. */
export function competitorOrigin(domain: string): string {
  const withScheme = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    throw new BadRequestException(`Invalid competitor domain: ${domain}`);
  }
}

/**
 * Competitor analysis (Module 3): CRUD, competitor crawls into a shadow
 * website (type STAGING, same project) reusing the real crawler, and
 * structure/positioning comparison. Pages/types are **measured crawl
 * data**; keyword gaps come from the KeywordGap table; external provider
 * estimates are explicitly reported as unavailable (never fabricated).
 */
@Injectable()
export class CompetitorsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CrawlingService) private readonly crawling: CrawlingService,
  ) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  private async getOr404(organizationId: string, actorId: string, competitorId: string) {
    const competitor = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.competitor.findFirst({
        where: { id: competitorId },
        include: { _count: { select: { backlinks: true, keywordGaps: true } } },
      }),
    );
    if (!competitor) throw new NotFoundException("Competitor not found");
    return competitor;
  }

  async create(organizationId: string, actorId: string, projectId: string, input: CreateCompetitorInput) {
    await this.assertProject(organizationId, actorId, projectId);
    const origin = competitorOrigin(input.domain);
    const host = new URL(origin).host;
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.competitor.create({
        data: {
          organizationId,
          projectId,
          name: input.name,
          domain: host,
          type: input.type,
        },
        include: { _count: { select: { backlinks: true, keywordGaps: true } } },
      }),
    );
  }

  async list(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.competitor.findMany({
        where: { projectId },
        include: { _count: { select: { backlinks: true, keywordGaps: true } } },
        orderBy: { createdAt: "desc" },
      }),
    );
  }

  async get(organizationId: string, actorId: string, competitorId: string) {
    return this.getOr404(organizationId, actorId, competitorId);
  }

  async update(organizationId: string, actorId: string, competitorId: string, input: UpdateCompetitorInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.competitor.update({
          where: { id: competitorId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.domain !== undefined ? { domain: new URL(competitorOrigin(input.domain)).host } : {}),
            ...(input.type !== undefined ? { type: input.type } : {}),
          },
          include: { _count: { select: { backlinks: true, keywordGaps: true } } },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Competitor not found");
      throw error;
    }
  }

  async remove(organizationId: string, actorId: string, competitorId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.competitor.delete({ where: { id: competitorId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Competitor not found");
      throw error;
    }
  }

  /** Finds (or creates) the shadow website holding this competitor's crawl. */
  private async shadowWebsite(organizationId: string, actorId: string, competitor: { projectId: string; domain: string; name: string }) {
    const origin = competitorOrigin(competitor.domain);
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const existing = await this.prisma.tenant.website.findFirst({
        where: { projectId: competitor.projectId, url: origin },
        select: { id: true },
      });
      if (existing) return existing;
      return this.prisma.tenant.website.create({
        data: {
          organizationId,
          projectId: competitor.projectId,
          url: origin,
          name: `Competitor: ${competitor.name}`,
          type: "STAGING",
        },
        select: { id: true },
      });
    });
  }

  /** Starts a real crawl of the competitor domain (202 via CrawlingService). */
  async crawl(organizationId: string, actorId: string, competitorId: string) {
    const competitor = await this.getOr404(organizationId, actorId, competitorId);
    const shadow = await this.shadowWebsite(organizationId, actorId, competitor);
    return this.crawling.start(organizationId, actorId, shadow.id, {});
  }

  private async typeDistribution(organizationId: string, actorId: string, websiteIds: string[]) {
    if (websiteIds.length === 0) return { totalPages: 0, byType: {} as Record<string, number> };
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId: { in: websiteIds } },
        select: { url: true, title: true, h1: true, pageType: true },
        take: 5_000,
      }),
    );
    const byType: Record<string, number> = {};
    for (const page of pages) {
      const type = page.pageType !== "UNKNOWN" ? page.pageType : classifyPageType(page).pageType;
      byType[type] = (byType[type] ?? 0) + 1;
    }
    return { totalPages: pages.length, byType };
  }

  /** Structure + positioning comparison (measured data only; estimates explicitly unavailable). */
  async compare(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const competitors = await this.list(organizationId, actorId, projectId);
    const ownWebsites = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findMany({
        where: { projectId, type: { not: "STAGING" } },
        select: { id: true, url: true, name: true },
      }),
    );
    const own = await this.typeDistribution(organizationId, actorId, ownWebsites.map((w) => w.id));

    const results = [];
    for (const competitor of competitors) {
      const shadowPages = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.website.findMany({
          where: { projectId, url: competitorOrigin(competitor.domain) },
          select: { id: true },
        }),
      );
      const theirs = await this.typeDistribution(organizationId, actorId, shadowPages.map((w) => w.id));
      const gaps = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keywordGap.findMany({
          where: { competitorId: competitor.id },
          include: { keyword: { select: { id: true, term: true, intent: true } } },
          take: 100,
        }),
      );
      const positioningGaps = Object.keys(theirs.byType).filter(
        (type) => type !== "UNKNOWN" && (own.byType[type] ?? 0) === 0,
      );
      results.push({
        competitor: { id: competitor.id, name: competitor.name, domain: competitor.domain, type: competitor.type },
        measured: {
          structure: { own, competitor: theirs },
          keywordGaps: gaps.map((gap) => ({
            keyword: gap.keyword.term,
            intent: gap.keyword.intent,
            gapType: gap.gapType,
            competitorPosition: gap.competitorPosition,
            ourPosition: gap.ourPosition,
          })),
          positioningGaps,
        },
        externalEstimates: null as null,
        externalEstimatesNote:
          "No external SEO data provider (Ahrefs/Semrush …) is connected — traffic/volume estimates are unavailable and are never fabricated. Connect an API provider to populate estimates.",
      });
    }
    return {
      projectId,
      ownWebsites: ownWebsites.map((w) => ({ id: w.id, name: w.name, url: w.url })),
      comparisons: results,
    };
  }
}
