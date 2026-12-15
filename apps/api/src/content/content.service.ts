import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type { CursorPagination } from "@seo/types";
import type {
  CreateContentBriefInput,
  CreateContentClusterInput,
  GenerateBriefInput,
  UpdateContentBriefInput,
  UpdateContentClusterInput,
} from "@seo/validators";
import { classifyIntent } from "../keywords/intent-classifier.js";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";

const INTENT_WORD_COUNTS: Record<string, number> = {
  INFORMATIONAL: 1800,
  COMMERCIAL: 1500,
  TRANSACTIONAL: 900,
  NAVIGATIONAL: 600,
};

function outlineForIntent(intent: string, term: string): string[] {
  switch (intent) {
    case "TRANSACTIONAL":
      return [`${term} — plans and pricing`, "What's included in each plan", "Get started in minutes", "Guarantees and support", "Frequently asked questions"];
    case "COMMERCIAL":
      return [`Best ${term} options compared`, "Features side by side", "Pricing breakdown", `Which ${term} should you choose?`, "Frequently asked questions"];
    case "NAVIGATIONAL":
      return [`${term} — access and login`, "Getting started guide", "Account and billing help", "Troubleshooting common issues"];
    default:
      return [
        `What is ${term}?`,
        `Why ${term} matters`,
        `How to get started with ${term}`,
        `${term} best practices`,
        `Common mistakes with ${term}`,
        `Frequently asked questions about ${term}`,
      ];
  }
}

/**
 * Content planning system (Module 3): thematic clusters aligned to keyword
 * groups/targets, topic-authority scoring from measured rankings, editorial
 * briefs (generated from keyword intent with outline + internal-link
 * suggestions) and the editorial calendar view.
 */
@Injectable()
export class ContentService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  // ── clusters ──────────────────────────────────────────────────────────────

  async createCluster(organizationId: string, actorId: string, projectId: string, input: CreateContentClusterInput) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      if (input.targetKeywordId) {
        const keyword = await this.prisma.tenant.keyword.findFirst({
          where: { id: input.targetKeywordId, projectId },
          select: { id: true },
        });
        if (!keyword) throw new NotFoundException("Target keyword not found in this project");
      }
      if (input.groupId) {
        const group = await this.prisma.tenant.keywordGroup.findFirst({
          where: { id: input.groupId, projectId },
          select: { id: true },
        });
        if (!group) throw new NotFoundException("Keyword group not found in this project");
      }
      if (input.pillarPageId) {
        const page = await this.prisma.tenant.websitePage.findFirst({
          where: { id: input.pillarPageId, website: { projectId } },
          select: { id: true },
        });
        if (!page) throw new NotFoundException("Pillar page not found in this project");
      }
      return this.prisma.tenant.contentCluster.create({
        data: {
          organizationId,
          projectId,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.pillarPageId !== undefined ? { pillarPageId: input.pillarPageId } : {}),
          ...(input.targetKeywordId !== undefined ? { targetKeywordId: input.targetKeywordId } : {}),
          ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
        },
      });
    });
  }

  async listClusters(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentCluster.findMany({
        where: { projectId },
        include: {
          pillarPage: { select: { id: true, url: true, title: true } },
          targetKeyword: { select: { id: true, term: true, intent: true } },
          group: { select: { id: true, name: true } },
          _count: { select: { briefs: true } },
        },
        orderBy: { name: "asc" },
      }),
    );
  }

  private async getClusterOr404(organizationId: string, actorId: string, clusterId: string) {
    const cluster = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentCluster.findFirst({
        where: { id: clusterId },
        include: {
          pillarPage: { select: { id: true, url: true, title: true } },
          targetKeyword: { select: { id: true, term: true, intent: true } },
          group: { select: { id: true, name: true } },
        },
      }),
    );
    if (!cluster) throw new NotFoundException("Content cluster not found");
    return cluster;
  }

  async getCluster(organizationId: string, actorId: string, clusterId: string) {
    return this.getClusterOr404(organizationId, actorId, clusterId);
  }

  async updateCluster(organizationId: string, actorId: string, clusterId: string, input: UpdateContentClusterInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.contentCluster.update({
          where: { id: clusterId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.pillarPageId !== undefined ? { pillarPageId: input.pillarPageId } : {}),
            ...(input.targetKeywordId !== undefined ? { targetKeywordId: input.targetKeywordId } : {}),
            ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
          },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Content cluster not found");
      throw error;
    }
  }

  async removeCluster(organizationId: string, actorId: string, clusterId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.contentCluster.delete({ where: { id: clusterId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Content cluster not found");
      throw error;
    }
  }

  /**
   * Topic authority per cluster from measured rankings of its keywords
   * (target keyword + group keywords). Score = clamp(100 − (avgPos−1)·3);
   * `null` with an explicit reason when no ranking data exists — rankings
   * are never fabricated.
   */
  async authority(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const clusters = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentCluster.findMany({
        where: { projectId },
        include: {
          targetKeyword: { select: { id: true, term: true } },
          group: { include: { keywords: { select: { keywordId: true } } } },
          _count: { select: { briefs: true } },
        },
        orderBy: { name: "asc" },
      }),
    );

    const results = [];
    for (const cluster of clusters) {
      const keywordIds = new Set<string>();
      if (cluster.targetKeywordId) keywordIds.add(cluster.targetKeywordId);
      for (const membership of cluster.group?.keywords ?? []) keywordIds.add(membership.keywordId);

      let score: number | null = null;
      let rankedKeywords = 0;
      if (keywordIds.size > 0) {
        const rankings = await this.prisma.withOrganization(organizationId, actorId, async () =>
          this.prisma.tenant.keywordRanking.findMany({
            where: { keywordId: { in: [...keywordIds] }, position: { not: null } },
            orderBy: { checkedAt: "desc" },
            take: 1_000,
          }),
        );
        const latestByKeyword = new Map<string, number>();
        for (const ranking of rankings) {
          if (!latestByKeyword.has(ranking.keywordId) && ranking.position !== null) {
            latestByKeyword.set(ranking.keywordId, ranking.position);
          }
        }
        rankedKeywords = latestByKeyword.size;
        if (rankedKeywords > 0) {
          const avg = [...latestByKeyword.values()].reduce((a, b) => a + b, 0) / rankedKeywords;
          score = Math.max(0, Math.min(100, Math.round(100 - (avg - 1) * 3)));
        }
      }
      results.push({
        clusterId: cluster.id,
        name: cluster.name,
        keywordCount: keywordIds.size,
        rankedKeywords,
        authorityScore: score,
        authorityNote:
          score === null
            ? "No measured rankings for this cluster's keywords yet — authority unavailable (run ranking checks to populate)."
            : "Derived from latest measured positions (score = clamp(100 − (avgPos−1)·3)).",
        briefCount: cluster._count.briefs,
      });
    }
    return { projectId, clusters: results };
  }

  // ── briefs + calendar ─────────────────────────────────────────────────────

  private async internalLinkSuggestions(organizationId: string, actorId: string, projectId: string, anchorTerm: string) {
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { website: { projectId } },
        select: { id: true, url: true, title: true, h1: true, inboundLinks: true, depth: true },
        orderBy: [{ inboundLinks: "desc" }, { depth: "asc" }],
        take: 50,
      }),
    );
    const hubs = pages.filter((p) => p.inboundLinks > 0).slice(0, 3);
    const orphans = pages.filter((p) => p.inboundLinks === 0 && p.depth > 0).slice(0, 5);
    return {
      linkFromHubs: hubs.map((page) => ({
        pageId: page.id,
        url: page.url,
        anchorSuggestion: anchorTerm,
        reason: `Strong hub page (${page.inboundLinks} inbound links) — link contextually to the new content.`,
      })),
      linkToOrphans: orphans.map((page) => ({
        pageId: page.id,
        url: page.url,
        anchorSuggestion: page.h1 ?? page.title ?? anchorTerm,
        reason: "Orphan page with no inbound links — the new content should link to it.",
      })),
    };
  }

  /** Generates a brief from a keyword (intent-aware outline + word count + link suggestions). */
  async generateBrief(organizationId: string, actorId: string, projectId: string, input: GenerateBriefInput) {
    await this.assertProject(organizationId, actorId, projectId);
    const keyword = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.findFirst({ where: { id: input.keywordId, projectId } }),
    );
    if (!keyword) throw new NotFoundException("Keyword not found in this project");
    if (input.clusterId) {
      await this.getClusterOr404(organizationId, actorId, input.clusterId);
    }
    const classification = classifyIntent(keyword.term);
    const intent = keyword.intent;
    const suggestions = await this.internalLinkSuggestions(organizationId, actorId, projectId, keyword.term);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentBrief.create({
        data: {
          organizationId,
          projectId,
          ...(input.clusterId ? { clusterId: input.clusterId } : {}),
          keywordId: keyword.id,
          title: keyword.term,
          searchIntent: intent,
          targetWordCount: INTENT_WORD_COUNTS[intent] ?? 1500,
          outline: outlineForIntent(intent, keyword.term),
          internalLinks: suggestions,
          status: "BRIEF_READY",
          ...(input.dueDate ? { dueDate: new Date(`${input.dueDate}T00:00:00.000Z`) } : {}),
        },
      }),
    );
    void classification;
  }

  async createBrief(organizationId: string, actorId: string, projectId: string, input: CreateContentBriefInput) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentBrief.create({
        data: {
          organizationId,
          projectId,
          title: input.title,
          ...(input.keywordId ? { keywordId: input.keywordId } : {}),
          ...(input.clusterId ? { clusterId: input.clusterId } : {}),
          searchIntent: input.searchIntent,
          ...(input.targetWordCount !== undefined ? { targetWordCount: input.targetWordCount } : {}),
          ...(input.dueDate ? { dueDate: new Date(`${input.dueDate}T00:00:00.000Z`) } : {}),
          ...(input.status ? { status: input.status } : {}),
        },
      }),
    );
  }

  async listBriefs(organizationId: string, actorId: string, projectId: string, pagination: CursorPagination) {
    await this.assertProject(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentBrief.findMany({
        where: { projectId },
        include: {
          keyword: { select: { id: true, term: true, intent: true } },
          cluster: { select: { id: true, name: true } },
        },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  private async getBriefOr404(organizationId: string, actorId: string, briefId: string) {
    const brief = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentBrief.findFirst({
        where: { id: briefId },
        include: {
          keyword: { select: { id: true, term: true, intent: true } },
          cluster: { select: { id: true, name: true } },
        },
      }),
    );
    if (!brief) throw new NotFoundException("Content brief not found");
    return brief;
  }

  async getBrief(organizationId: string, actorId: string, briefId: string) {
    return this.getBriefOr404(organizationId, actorId, briefId);
  }

  async updateBrief(organizationId: string, actorId: string, briefId: string, input: UpdateContentBriefInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.contentBrief.update({
          where: { id: briefId },
          data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.searchIntent !== undefined ? { searchIntent: input.searchIntent } : {}),
            ...(input.targetWordCount !== undefined ? { targetWordCount: input.targetWordCount } : {}),
            ...(input.dueDate !== undefined ? { dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : null } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.publishedUrl !== undefined ? { publishedUrl: input.publishedUrl } : {}),
            ...(input.outline !== undefined ? { outline: input.outline } : {}),
          },
          include: {
            keyword: { select: { id: true, term: true, intent: true } },
            cluster: { select: { id: true, name: true } },
          },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Content brief not found");
      throw error;
    }
  }

  async removeBrief(organizationId: string, actorId: string, briefId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.contentBrief.delete({ where: { id: briefId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Content brief not found");
      throw error;
    }
  }

  /** Editorial calendar for a `YYYY-MM` month (briefs grouped by due date). */
  async calendar(organizationId: string, actorId: string, projectId: string, month: string) {
    await this.assertProject(organizationId, actorId, projectId);
    if (!/^\d{4}-\d{2}$/.test(month)) {
      throw new BadRequestException("month must use YYYY-MM format");
    }
    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const briefs = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.contentBrief.findMany({
        where: { projectId, dueDate: { gte: start, lt: end } },
        include: {
          keyword: { select: { id: true, term: true, intent: true } },
          cluster: { select: { id: true, name: true } },
        },
        orderBy: { dueDate: "asc" },
        take: 500,
      }),
    );
    const byDate: Record<string, typeof briefs> = {};
    for (const brief of briefs) {
      const key = brief.dueDate ? brief.dueDate.toISOString().slice(0, 10) : "unscheduled";
      (byDate[key] ??= []).push(brief);
    }
    return { projectId, month, byDate, total: briefs.length };
  }

  /** Internal-link suggestions for orphan pages of a website (hub sources + anchor text). */
  async linkSuggestions(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: { id: true, url: true, title: true, h1: true, inboundLinks: true, depth: true },
        take: 5_000,
      }),
    );
    const hubs = [...pages].filter((p) => p.inboundLinks > 0).sort((a, b) => b.inboundLinks - a.inboundLinks).slice(0, 5);
    const orphans = pages.filter((p) => p.inboundLinks === 0 && p.depth > 0);
    return {
      websiteId,
      projectId: website.projectId,
      orphanCount: orphans.length,
      suggestions: orphans.map((orphan) => ({
        orphanPage: { id: orphan.id, url: orphan.url, title: orphan.title },
        suggestedFrom: hubs.map((hub) => ({
          pageId: hub.id,
          url: hub.url,
          anchorSuggestion: orphan.h1 ?? orphan.title ?? orphan.url,
          reason: `Add a contextual link from this hub (${hub.inboundLinks} inbound links) to the orphan page.`,
        })),
      })),
    };
  }
}
