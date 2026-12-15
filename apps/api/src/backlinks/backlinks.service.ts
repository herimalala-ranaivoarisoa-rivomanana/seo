import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { CursorPagination } from "@seo/types";
import type { BacklinkImportInput } from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * Backlink analysis (Module 3): CSV/API import with deduplication,
 * referring-domain and anchor-text analytics, link-type distribution and
 * operator-driven lost-link detection. No live provider is connected by
 * default — imported rows are labeled `source: csv|api` via import metadata
 * in responses, and nothing is fabricated when disconnected.
 */
@Injectable()
export class BacklinksService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  /** Imports rows (max 5,000), upserting by (sourceUrl, targetUrl, competitorId). */
  async importBacklinks(organizationId: string, actorId: string, projectId: string, input: BacklinkImportInput) {
    await this.assertProject(organizationId, actorId, projectId);
    if (input.competitorId) {
      const competitor = await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.competitor.findFirst({ where: { id: input.competitorId as string, projectId }, select: { id: true } }),
      );
      if (!competitor) throw new NotFoundException("Competitor not found for this project");
    }

    let imported = 0;
    let updated = 0;
    // Dedupe intra-payload first (last row wins per natural key): processing
    // duplicates concurrently would let both rows "create" before either is
    // visible, breaking the imported/updated contract.
    const uniqueByKey = new Map<string, (typeof input.rows)[number]>();
    for (const row of input.rows) {
      const key = `${row.sourceUrl}\n${row.targetUrl}\n${input.competitorId ?? ""}`;
      if (uniqueByKey.has(key)) updated += 1;
      uniqueByKey.set(key, row);
    }
    const uniqueRows = [...uniqueByKey.values()];
    const chunkSize = 50;
    for (let i = 0; i < uniqueRows.length; i += chunkSize) {
      const chunk = uniqueRows.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (row) => {
          const existing = await this.prisma.withOrganization(organizationId, actorId, async () =>
            this.prisma.tenant.backlink.findFirst({
              where: {
                sourceUrl: row.sourceUrl,
                targetUrl: row.targetUrl,
                ...(input.competitorId ? { competitorId: input.competitorId } : { competitorId: null }),
              },
              select: { id: true },
            }),
          );
          const now = new Date();
          const data = {
            ...(row.anchorText !== undefined ? { anchorText: row.anchorText } : {}),
            ...(row.linkType !== undefined ? { linkType: row.linkType } : {}),
            ...(row.domainAuthority !== undefined ? { domainAuthority: row.domainAuthority } : {}),
            ...(row.pageAuthority !== undefined ? { pageAuthority: row.pageAuthority } : {}),
            ...(row.spamScore !== undefined ? { spamScore: row.spamScore } : {}),
            lastSeen: row.lastSeen ? new Date(row.lastSeen) : now,
            status: "ACTIVE" as const,
            lostAt: null,
          };
          if (existing) {
            await this.prisma.withOrganization(organizationId, actorId, async () =>
              this.prisma.tenant.backlink.update({ where: { id: existing.id }, data }),
            );
            updated += 1;
          } else {
            await this.prisma.withOrganization(organizationId, actorId, async () =>
              this.prisma.tenant.backlink.create({
                data: {
                  organizationId,
                  ...(input.competitorId ? { competitorId: input.competitorId } : {}),
                  sourceUrl: row.sourceUrl,
                  targetUrl: row.targetUrl,
                  firstSeen: row.firstSeen ? new Date(row.firstSeen) : (data.lastSeen as Date),
                  ...data,
                } as never,
              }),
            );
            imported += 1;
          }
        }),
      );
    }
    return { source: input.source, requested: input.rows.length, imported, updated };
  }

  async list(
    organizationId: string,
    actorId: string,
    projectId: string,
    pagination: CursorPagination,
    filters: { status?: string; linkType?: string; competitorId?: string } = {},
  ) {
    await this.assertProject(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.backlink.findMany({
        where: {
          ...(filters.status ? { status: filters.status as never } : {}),
          ...(filters.linkType ? { linkType: filters.linkType as never } : {}),
          ...(filters.competitorId ? { competitorId: filters.competitorId } : {}),
        },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  /** Distribution analytics computed from imported rows only. */
  async overview(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.backlink.findMany({
        select: { sourceUrl: true, anchorText: true, linkType: true, status: true, domainAuthority: true },
        take: 10_000,
      }),
    );
    const hosts = new Set<string>();
    const anchors = new Map<string, number>();
    const byLinkType: Record<string, number> = { DOFOLLOW: 0, NOFOLLOW: 0, UGC: 0, SPONSORED: 0 };
    let lost = 0;
    let daSum = 0;
    let daCount = 0;
    for (const row of rows) {
      try {
        hosts.add(new URL(row.sourceUrl).hostname.toLowerCase());
      } catch {
        hosts.add(row.sourceUrl);
      }
      const anchor = (row.anchorText ?? "").trim().toLowerCase() || "(empty)";
      anchors.set(anchor, (anchors.get(anchor) ?? 0) + 1);
      byLinkType[row.linkType] = (byLinkType[row.linkType] ?? 0) + 1;
      if (row.status === "LOST") lost += 1;
      if (row.domainAuthority !== null) {
        daSum += row.domainAuthority;
        daCount += 1;
      }
    }
    const topAnchors = [...anchors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([anchor, count]) => ({ anchor, count, share: rows.length > 0 ? Number(((count / rows.length) * 100).toFixed(1)) : 0 }));
    return {
      projectId,
      dataSource: "imported" as const,
      note: "Computed from imported rows only. No live backlink provider is connected — connect an API provider (Phase 5+) for continuous discovery; nothing here is fabricated.",
      totalBacklinks: rows.length,
      referringDomains: hosts.size,
      lostBacklinks: lost,
      activeBacklinks: rows.length - lost,
      averageDomainAuthority: daCount > 0 ? Number((daSum / daCount).toFixed(1)) : null,
      byLinkType,
      topAnchors,
    };
  }

  /**
   * Lost-link detection: marks ACTIVE backlinks whose source URL is absent
   * from the operator-supplied live set as LOST (with timestamp). Caller
   * supplies the live set (e.g. from a fresh provider export) — the system
   * never invents liveness.
   */
  async detectLost(organizationId: string, actorId: string, projectId: string, liveSourceUrls: string[]) {
    await this.assertProject(organizationId, actorId, projectId);
    if (liveSourceUrls.length === 0) {
      throw new BadRequestException("liveSourceUrls must not be empty — refusing to mark every backlink lost");
    }
    const live = new Set(liveSourceUrls);
    const active = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.backlink.findMany({
        where: { status: "ACTIVE" },
        select: { id: true, sourceUrl: true },
        take: 10_000,
      }),
    );
    const lostIds = active.filter((b) => !live.has(b.sourceUrl)).map((b) => b.id);
    if (lostIds.length > 0) {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.backlink.updateMany({
          where: { id: { in: lostIds } },
          data: { status: "LOST", lostAt: new Date() },
        }),
      );
    }
    return { checked: active.length, markedLost: lostIds.length, stillActive: active.length - lostIds.length };
  }
}
