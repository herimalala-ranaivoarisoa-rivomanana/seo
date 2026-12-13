import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type { CreateProjectInput, UpdateProjectInput } from "@seo/validators";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * Project persistence. Every operation runs inside
 * `PrismaService.withOrganization(...)` so the `$extends` tenant extension
 * scopes all reads/writes fail-closed (ADR-002). Cross-tenant ids surface
 * as 404 — existence of other tenants' data is never leaked.
 */
@Injectable()
export class ProjectsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(organizationId: string, actorId: string, input: CreateProjectInput) {
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.create({
        data: {
          organizationId,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          type: input.type,
        },
        include: { _count: { select: { websites: true, crawlSessions: true } } },
      }),
    );
  }

  async list(organizationId: string, actorId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findMany({
        include: { _count: { select: { websites: true, crawlSessions: true } } },
        orderBy: { createdAt: "desc" },
      }),
    );
  }

  /** Loads a project or throws 404 (including cross-tenant ids). */
  async getByIdOr404(organizationId: string, actorId: string, projectId: string) {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({
        where: { id: projectId },
        include: { _count: { select: { websites: true, crawlSessions: true, keywords: true } } },
      }),
    );
    if (!project) throw new NotFoundException("Project not found");
    return project;
  }

  async update(organizationId: string, actorId: string, projectId: string, input: UpdateProjectInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.project.update({
          where: { id: projectId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.type !== undefined ? { type: input.type } : {}),
          },
          include: { _count: { select: { websites: true, crawlSessions: true } } },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Project not found");
      throw error;
    }
  }

  /** Soft-delete via the tenant extension (deletedAt stamp). */
  async remove(organizationId: string, actorId: string, projectId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.project.delete({ where: { id: projectId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Project not found");
      throw error;
    }
  }

  /**
   * Latest audit score across the project's websites (or `null` when no
   * crawl+audit has run yet — Phase 3+ populates SeoAudit rows).
   */
  async auditSummary(organizationId: string, actorId: string, projectId: string) {
    await this.getByIdOr404(organizationId, actorId, projectId);
    const latest = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.seoAudit.findFirst({
        where: { website: { projectId } },
        include: { website: { select: { id: true, name: true, url: true } } },
        orderBy: { completedAt: "desc" },
      }),
    );
    return { projectId, latestAudit: latest };
  }
}
