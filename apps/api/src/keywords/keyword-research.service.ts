import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type { CursorPagination } from "@seo/types";
import type {
  CreateKeywordGroupInput,
  CreateKeywordInput,
  CreateKeywordTargetInput,
  UpdateKeywordGroupInput,
  UpdateKeywordInput,
} from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { classifyIntent, type SearchIntentName } from "./intent-classifier.js";

export interface KeywordListFilters {
  intent?: SearchIntentName;
  groupId?: string;
  search?: string;
}

const KEYWORD_INCLUDE = {
  groups: { include: { group: { select: { id: true, name: true, color: true } } } },
  targets: {
    include: {
      page: { select: { id: true, url: true, title: true, websiteId: true } },
    },
  },
  _count: { select: { rankings: true } },
} as const;

/**
 * Keyword Research Manager (Module 1): keywords, thematic groups, automatic
 * intent classification, primary/secondary page targeting and bulk import.
 * All operations are tenant-scoped through the `$extends` extension.
 */
@Injectable()
export class KeywordResearchService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Pure classification passthrough (also used when creating without an intent). */
  classify(term: string) {
    return classifyIntent(term);
  }

  private async assertProjectExists(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  private async getKeywordOr404(organizationId: string, actorId: string, keywordId: string) {
    const keyword = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.findFirst({ where: { id: keywordId }, include: KEYWORD_INCLUDE }),
    );
    if (!keyword) throw new NotFoundException("Keyword not found");
    return keyword;
  }

  private async getGroupOr404(organizationId: string, actorId: string, groupId: string) {
    const group = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordGroup.findFirst({
        where: { id: groupId },
        include: {
          _count: { select: { keywords: true } },
          keywords: { include: { keyword: { select: { id: true, term: true, intent: true } } } },
        },
      }),
    );
    if (!group) throw new NotFoundException("Keyword group not found");
    return group;
  }

  async createKeyword(organizationId: string, actorId: string, projectId: string, input: CreateKeywordInput) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    const intent = input.intent ?? classifyIntent(input.term).intent;
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.create({
        data: {
          organizationId,
          projectId,
          term: input.term,
          language: input.language,
          country: input.country,
          intent,
          ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
          ...(input.volume !== undefined ? { volume: input.volume } : {}),
          ...(input.cpc !== undefined ? { cpc: input.cpc } : {}),
          tags: input.tags,
        },
        include: KEYWORD_INCLUDE,
      }),
    );
  }

  /** Bulk import (max 500): missing intents are auto-classified; duplicates are skipped. */
  async bulkCreateKeywords(
    organizationId: string,
    actorId: string,
    projectId: string,
    inputs: CreateKeywordInput[],
  ) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    const created = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.createMany({
        data: inputs.map((input) => ({
          organizationId,
          projectId,
          term: input.term,
          language: input.language,
          country: input.country,
          intent: input.intent ?? classifyIntent(input.term).intent,
          ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
          ...(input.volume !== undefined ? { volume: input.volume } : {}),
          ...(input.cpc !== undefined ? { cpc: input.cpc } : {}),
          tags: input.tags,
        })),
        skipDuplicates: true,
      }),
    );
    return { requested: inputs.length, created: created.count, skipped: inputs.length - created.count };
  }

  async listKeywords(
    organizationId: string,
    actorId: string,
    projectId: string,
    pagination: CursorPagination,
    filters: KeywordListFilters = {},
  ) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.findMany({
        where: {
          projectId,
          ...(filters.intent ? { intent: filters.intent } : {}),
          ...(filters.search ? { term: { contains: filters.search, mode: "insensitive" as const } } : {}),
          ...(filters.groupId ? { groups: { some: { groupId: filters.groupId } } } : {}),
        },
        include: KEYWORD_INCLUDE,
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async getKeyword(organizationId: string, actorId: string, keywordId: string) {
    return this.getKeywordOr404(organizationId, actorId, keywordId);
  }

  async updateKeyword(
    organizationId: string,
    actorId: string,
    keywordId: string,
    input: UpdateKeywordInput,
  ) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keyword.update({
          where: { id: keywordId },
          data: {
            ...(input.term !== undefined ? { term: input.term } : {}),
            ...(input.language !== undefined ? { language: input.language } : {}),
            ...(input.country !== undefined ? { country: input.country } : {}),
            ...(input.intent !== undefined ? { intent: input.intent } : {}),
            ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
            ...(input.volume !== undefined ? { volume: input.volume } : {}),
            ...(input.cpc !== undefined ? { cpc: input.cpc } : {}),
            ...(input.tags !== undefined ? { tags: input.tags } : {}),
          },
          include: KEYWORD_INCLUDE,
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Keyword not found");
      throw error;
    }
  }

  async removeKeyword(organizationId: string, actorId: string, keywordId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keyword.delete({ where: { id: keywordId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Keyword not found");
      throw error;
    }
  }

  /** Historical rankings of a keyword (populated by ranking checks in later phases). */
  async listRankings(organizationId: string, actorId: string, keywordId: string) {
    await this.getKeywordOr404(organizationId, actorId, keywordId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordRanking.findMany({
        where: { keywordId },
        include: { page: { select: { id: true, url: true } } },
        orderBy: { checkedAt: "desc" },
        take: 500,
      }),
    );
  }

  // --------------------------------------------------------------------------
  // Groups
  // --------------------------------------------------------------------------

  async createGroup(
    organizationId: string,
    actorId: string,
    projectId: string,
    input: CreateKeywordGroupInput,
  ) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    if (input.parentId) {
      const parent = await this.getGroupOr404(organizationId, actorId, input.parentId);
      if (parent.projectId !== projectId) {
        throw new BadRequestException("Parent group belongs to a different project");
      }
    }
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordGroup.create({
        data: {
          organizationId,
          projectId,
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        },
        include: { _count: { select: { keywords: true } } },
      }),
    );
  }

  async listGroups(organizationId: string, actorId: string, projectId: string) {
    await this.assertProjectExists(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordGroup.findMany({
        where: { projectId },
        include: { _count: { select: { keywords: true } } },
        orderBy: { name: "asc" },
      }),
    );
  }

  async getGroup(organizationId: string, actorId: string, groupId: string) {
    return this.getGroupOr404(organizationId, actorId, groupId);
  }

  async updateGroup(
    organizationId: string,
    actorId: string,
    groupId: string,
    input: UpdateKeywordGroupInput,
  ) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keywordGroup.update({
          where: { id: groupId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.color !== undefined ? { color: input.color } : {}),
            ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
          },
          include: { _count: { select: { keywords: true } } },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Keyword group not found");
      throw error;
    }
  }

  async removeGroup(organizationId: string, actorId: string, groupId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keywordGroup.delete({ where: { id: groupId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Keyword group not found");
      throw error;
    }
  }

  /** Assigns a keyword to a thematic group (same project required). */
  async addKeywordToGroup(organizationId: string, actorId: string, groupId: string, keywordId: string) {
    const group = await this.getGroupOr404(organizationId, actorId, groupId);
    const keyword = await this.getKeywordOr404(organizationId, actorId, keywordId);
    if (keyword.projectId !== group.projectId) {
      throw new BadRequestException("Keyword and group belong to different projects");
    }
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordGroupKeyword.create({
        data: { organizationId, groupId, keywordId },
      }),
    );
  }

  async removeKeywordFromGroup(
    organizationId: string,
    actorId: string,
    groupId: string,
    keywordId: string,
  ): Promise<void> {
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      const membership = await this.prisma.tenant.keywordGroupKeyword.findFirst({
        where: { groupId, keywordId },
      });
      if (!membership) throw new NotFoundException("Keyword is not in this group");
      await this.prisma.tenant.keywordGroupKeyword.delete({ where: { id: membership.id } });
    });
  }

  // --------------------------------------------------------------------------
  // Page targets (primary / secondary mapping)
  // --------------------------------------------------------------------------

  /** Maps a keyword to a target page as PRIMARY or SECONDARY. */
  async createTarget(
    organizationId: string,
    actorId: string,
    keywordId: string,
    input: CreateKeywordTargetInput,
  ) {
    await this.getKeywordOr404(organizationId, actorId, keywordId);
    const page = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findFirst({
        where: { id: input.pageId },
        select: { id: true, url: true },
      }),
    );
    if (!page) throw new NotFoundException("Target page not found");
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordTarget.create({
        data: { organizationId, keywordId, pageId: input.pageId, role: input.role },
        include: { page: { select: { id: true, url: true, title: true, websiteId: true } } },
      }),
    );
  }

  async listTargets(organizationId: string, actorId: string, keywordId: string) {
    await this.getKeywordOr404(organizationId, actorId, keywordId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keywordTarget.findMany({
        where: { keywordId },
        include: { page: { select: { id: true, url: true, title: true, websiteId: true } } },
        orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      }),
    );
  }

  async removeTarget(
    organizationId: string,
    actorId: string,
    keywordId: string,
    targetId: string,
  ): Promise<void> {
    await this.prisma.withOrganization(organizationId, actorId, async () => {
      const target = await this.prisma.tenant.keywordTarget.findFirst({
        where: { id: targetId, keywordId },
      });
      if (!target) throw new NotFoundException("Keyword target not found");
      await this.prisma.tenant.keywordTarget.delete({ where: { id: target.id } });
    });
  }
}
