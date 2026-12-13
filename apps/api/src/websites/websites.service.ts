import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type { CursorPagination } from "@seo/types";
import type { CreateWebsiteInput, UpdateWebsiteInput } from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface PageListFilters {
  statusCode?: number;
  minDepth?: number;
  maxDepth?: number;
}

/**
 * Website + WebsitePage persistence (tenant-scoped via the `$extends`
 * extension). Pages are the crawl corpus consumed by the Crawl Visualizer
 * (Phase 2) and populated by the crawler (Phase 3).
 */
@Injectable()
export class WebsitesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Verifies a project exists in this tenant (404 otherwise). */
  async assertProjectExists(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  /** Verifies a website exists in this tenant (404 otherwise). */
  async assertWebsiteExists(organizationId: string, actorId: string, websiteId: string): Promise<void> {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId }, select: { id: true } }),
    );
    if (!website) throw new NotFoundException("Website not found");
  }

  async create(
    organizationId: string,
    actorId: string,
    projectId: string,
    input: CreateWebsiteInput,
  ) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.create({
        data: {
          organizationId,
          projectId,
          url: input.url,
          name: input.name,
          type: input.type,
          ...(input.sitemapUrl !== undefined ? { sitemapUrl: input.sitemapUrl } : {}),
          ...(input.robotsTxtUrl !== undefined ? { robotsTxtUrl: input.robotsTxtUrl } : {}),
        },
        include: { _count: { select: { pages: true, crawlSessions: true } } },
      }),
    );
  }

  async listByProject(organizationId: string, actorId: string, projectId: string) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findMany({
        where: { projectId },
        include: { _count: { select: { pages: true, crawlSessions: true } } },
        orderBy: { createdAt: "desc" },
      }),
    );
  }

  async getByIdOr404(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({
        where: { id: websiteId },
        include: { _count: { select: { pages: true, crawlSessions: true, seoIssues: true } } },
      }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  async update(
    organizationId: string,
    actorId: string,
    websiteId: string,
    input: UpdateWebsiteInput,
  ) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.website.update({
          where: { id: websiteId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.type !== undefined ? { type: input.type } : {}),
            ...(input.sitemapUrl !== undefined ? { sitemapUrl: input.sitemapUrl } : {}),
            ...(input.robotsTxtUrl !== undefined ? { robotsTxtUrl: input.robotsTxtUrl } : {}),
          },
          include: { _count: { select: { pages: true, crawlSessions: true } } },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Website not found");
      throw error;
    }
  }

  /** Soft-delete via the tenant extension. */
  async remove(organizationId: string, actorId: string, websiteId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.website.delete({ where: { id: websiteId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Website not found");
      throw error;
    }
  }

  /** Cursor-paginated discovered pages of a website, with optional filters. */
  async listPages(
    organizationId: string,
    actorId: string,
    websiteId: string,
    pagination: CursorPagination,
    filters: PageListFilters = {},
  ) {
    await this.assertWebsiteExists(organizationId, actorId, websiteId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: {
          websiteId,
          ...(filters.statusCode !== undefined ? { statusCode: filters.statusCode } : {}),
          ...(filters.minDepth !== undefined ? { depth: { gte: filters.minDepth } } : {}),
          ...(filters.maxDepth !== undefined ? { depth: { lte: filters.maxDepth } } : {}),
        },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** One discovered page (404 cross-tenant). */
  async getPageOr404(organizationId: string, actorId: string, websiteId: string, pageId: string) {
    const page = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findFirst({ where: { id: pageId, websiteId } }),
    );
    if (!page) throw new NotFoundException("Page not found");
    return page;
  }

  /**
   * Flat page list across all websites of a project (keyword→page mapping
   * dropdown source). Capped at `limit` (max 500) ordered by website, depth, URL.
   */
  async listProjectPages(
    organizationId: string,
    actorId: string,
    projectId: string,
    limit = 200,
  ) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { website: { projectId } },
        include: { website: { select: { id: true, name: true, url: true } } },
        orderBy: [{ websiteId: "asc" }, { depth: "asc" }, { url: "asc" }],
        take: Math.min(Math.max(limit, 1), 500),
      }),
    );
  }
}
