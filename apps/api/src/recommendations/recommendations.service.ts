import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import type {
  AssignRecommendationInput,
  DeferRecommendationInput,
  ListRecommendationsQueryInput,
  RecommendationNoteInput,
} from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";

type RecommendationStatusValue =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "DEFERRED";

/** Allowed source statuses per workflow action (invalid transitions → 409). */
const TRANSITIONS: Record<string, RecommendationStatusValue[]> = {
  accept: ["PENDING", "DEFERRED"],
  reject: ["PENDING", "DEFERRED", "APPROVED"],
  defer: ["PENDING", "APPROVED"],
  assign: ["PENDING", "APPROVED", "DEFERRED", "IN_PROGRESS"],
  complete: ["PENDING", "APPROVED", "IN_PROGRESS", "DEFERRED"],
  verify: ["PENDING", "APPROVED", "IN_PROGRESS", "COMPLETED", "DEFERRED"],
};

/**
 * Recommendation Center (Module 7): organization-wide inbox over all
 * Recommendation rows (agents, audits, rules) with a strict workflow:
 * accept / reject / defer / assign / complete / verify. Every transition
 * writes an explicit AuditLog entry (the tenant extension's automatic
 * UPDATE audit complements it).
 */
@Injectable()
export class RecommendationsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async list(organizationId: string, actorId: string, filters: ListRecommendationsQueryInput) {
    const pagination: CursorPagination = {
      ...(filters.cursor ? { cursor: filters.cursor } : {}),
      limit: filters.limit,
      direction: "backward",
    };
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const rows = await this.prisma.tenant.recommendation.findMany({
        where: {
          ...(filters.status ? { status: filters.status } : {}),
          ...(filters.priority ? { priority: filters.priority } : {}),
          ...(filters.type ? { type: filters.type } : {}),
          ...(filters.projectId ? { projectId: filters.projectId } : {}),
          ...(filters.websiteId ? { websiteId: filters.websiteId } : {}),
          ...(filters.assigneeId ? { assigneeId: filters.assigneeId } : {}),
          ...(filters.unassigned === "true" ? { assigneeId: null } : {}),
          ...(filters.search
            ? {
                OR: [
                  { title: { contains: filters.search, mode: "insensitive" as const } },
                  { description: { contains: filters.search, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        include: {
          project: { select: { id: true, name: true } },
          website: { select: { id: true, name: true, url: true } },
          assignee: { select: { id: true, name: true, email: true } },
        },
        ...cursorArgs(pagination),
      });
      return paginateRows(rows, pagination);
    });
  }

  async getById(organizationId: string, actorId: string, recommendationId: string) {
    return this.prisma.withOrganization(organizationId, actorId, async () => {
      const recommendation = await this.prisma.tenant.recommendation.findFirst({
        where: { id: recommendationId },
        include: {
          project: { select: { id: true, name: true } },
          website: { select: { id: true, name: true, url: true } },
          assignee: { select: { id: true, name: true, email: true } },
          actions: { orderBy: { createdAt: "desc" }, take: 20 },
        },
      });
      if (!recommendation) throw new NotFoundException("Recommendation not found");
      const auditTrail = await this.prisma.tenant.auditLog.findMany({
        where: { entity: "Recommendation", entityId: recommendationId },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      return { ...recommendation, auditTrail };
    });
  }

  private async load(organizationId: string, actorId: string, recommendationId: string) {
    const recommendation = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.recommendation.findFirst({
        where: { id: recommendationId },
        select: {
          id: true, status: true, assigneeId: true, dueDate: true,
          title: true, seoIssueId: true, pageId: true, keywordId: true,
        },
      }),
    );
    if (!recommendation) throw new NotFoundException("Recommendation not found");
    return recommendation;
  }

  private assertTransition(action: string, current: RecommendationStatusValue): void {
    const allowed = TRANSITIONS[action] ?? [];
    if (!allowed.includes(current)) {
      throw new ConflictException(
        `Cannot ${action} a recommendation in status ${current}. Allowed from: ${allowed.join(", ")}.`,
      );
    }
  }

  private async recordAudit(
    organizationId: string,
    actorId: string,
    recommendationId: string,
    action: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    note?: string,
  ): Promise<void> {
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.base.auditLog.create({
        data: {
          organizationId,
          actorId,
          action: `RECOMMENDATION_${action.toUpperCase()}`,
          entity: "Recommendation",
          entityId: recommendationId,
          diff: { before, after } as never,
          metadata: { note: note ?? null } as never,
        },
      }),
    );
  }

  private async transition(
    organizationId: string,
    actorId: string,
    recommendationId: string,
    action: string,
    toStatus: RecommendationStatusValue,
    extra: Record<string, unknown>,
    note?: string,
  ) {
    const current = await this.load(organizationId, actorId, recommendationId);
    this.assertTransition(action, current.status as RecommendationStatusValue);
    const before: Record<string, unknown> = {
      status: current.status,
      assigneeId: current.assigneeId,
      dueDate: current.dueDate?.toISOString() ?? null,
    };
    const updated = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.recommendation.update({
        where: { id: recommendationId },
        data: { status: toStatus as never, ...extra } as never,
      }),
    );
    await this.recordAudit(
      organizationId,
      actorId,
      recommendationId,
      action,
      before,
      {
        status: toStatus,
        assigneeId: (extra.assigneeId as string | undefined) ?? current.assigneeId,
        dueDate: (extra.dueDate as Date | undefined)?.toISOString() ?? current.dueDate?.toISOString() ?? null,
      },
      note,
    );
    return updated;
  }

  async accept(organizationId: string, actorId: string, recommendationId: string, input: RecommendationNoteInput) {
    return this.transition(organizationId, actorId, recommendationId, "accept", "APPROVED", {}, input.note);
  }

  async reject(organizationId: string, actorId: string, recommendationId: string, input: RecommendationNoteInput) {
    return this.transition(organizationId, actorId, recommendationId, "reject", "REJECTED", {}, input.note);
  }

  async defer(organizationId: string, actorId: string, recommendationId: string, input: DeferRecommendationInput) {
    const extra: Record<string, unknown> = {};
    if (input.dueDate) extra.dueDate = new Date(input.dueDate);
    return this.transition(organizationId, actorId, recommendationId, "defer", "DEFERRED", extra, input.note);
  }

  async assign(organizationId: string, actorId: string, recommendationId: string, input: AssignRecommendationInput) {
    const current = await this.load(organizationId, actorId, recommendationId);
    this.assertTransition("assign", current.status as RecommendationStatusValue);
    const member = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.organizationMember.findFirst({
        where: { userId: input.userId },
        select: { userId: true },
      }),
    );
    if (!member) {
      throw new NotFoundException("Assignee is not a member of this organization");
    }
    return this.transition(organizationId, actorId, recommendationId, "assign", current.status as RecommendationStatusValue, {
      assigneeId: input.userId,
    });
  }

  async complete(organizationId: string, actorId: string, recommendationId: string, input: RecommendationNoteInput) {
    return this.transition(
      organizationId,
      actorId,
      recommendationId,
      "complete",
      "COMPLETED",
      { completedAt: new Date() },
      input.note,
    );
  }

  /**
   * Verify Result: re-evaluates the linked evidence (SeoIssue status,
   * crawled page HTTP status, or latest keyword ranking) and records the
   * outcome in the audit trail. Status is not force-changed — the outcome
   * is returned for the human to judge.
   */
  async verify(organizationId: string, actorId: string, recommendationId: string, input: RecommendationNoteInput) {
    const current = await this.load(organizationId, actorId, recommendationId);
    this.assertTransition("verify", current.status as RecommendationStatusValue);
    let verified = false;
    let evidence = "No linked issue, page or keyword to re-evaluate.";

    if (current.seoIssueId) {
      const issue = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.seoIssue.findFirst({
          where: { id: current.seoIssueId as string },
          select: { status: true, title: true },
        }),
      );
      if (issue) {
        verified = issue.status === "FIXED";
        evidence = `Linked SeoIssue "${issue.title}" is ${issue.status}.`;
      } else {
        evidence = "Linked SeoIssue no longer exists.";
      }
    } else if (current.pageId) {
      const page = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.websitePage.findFirst({
          where: { id: current.pageId as string },
          select: { url: true, statusCode: true, crawledAt: true },
        }),
      );
      if (page) {
        verified = page.statusCode !== null && page.statusCode < 400;
        evidence = `Page ${page.url} last crawled HTTP ${page.statusCode ?? "unknown"}${page.crawledAt ? ` at ${page.crawledAt.toISOString()}` : ""}.`;
      } else {
        evidence = "Linked page no longer exists in crawl data.";
      }
    } else if (current.keywordId) {
      const ranking = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.keywordRanking.findFirst({
          where: { keywordId: current.keywordId as string },
          orderBy: { checkedAt: "desc" },
          select: { position: true, checkedAt: true },
        }),
      );
      if (ranking) {
        verified = true;
        evidence = `Keyword latest tracked position #${ranking.position} (checked ${ranking.checkedAt.toISOString()}).`;
      } else {
        evidence = "No ranking recorded for the linked keyword yet.";
      }
    }

    await this.recordAudit(
      organizationId,
      actorId,
      recommendationId,
      "verify",
      { status: current.status },
      { status: current.status, verified, evidence },
      input.note,
    );
    return {
      recommendationId,
      verified,
      evidence,
      checkedAt: new Date().toISOString(),
    };
  }
}
