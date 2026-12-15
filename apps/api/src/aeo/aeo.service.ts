import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  AEO_ISSUE_TYPES,
  AEO_SCORE_DISCLAIMER,
  evaluateAeoPage,
  type ContentSignalsInput,
} from "./aeo-rules.js";

function parseSignals(raw: unknown): ContentSignalsInput {
  if (raw === null || typeof raw !== "object") return {};
  const record = raw as Record<string, unknown>;
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  return {
    qnaBlocks: num(record["qnaBlocks"]),
    definitionCount: num(record["definitionCount"]),
    listCount: num(record["listCount"]),
    tableCount: num(record["tableCount"]),
    citationCount: num(record["citationCount"]),
    questionHeadings: Array.isArray(record["questionHeadings"])
      ? (record["questionHeadings"] as unknown[]).filter((h): h is string => typeof h === "string")
      : undefined,
    hasAuthorOrDate: record["hasAuthorOrDate"] === true,
    faqSchemaPresent: record["faqSchemaPresent"] === true,
  };
}

/**
 * AEO analyzer service (Module 4): scores answer-readiness per page from
 * crawler-extracted content signals + keyword target intents, persists
 * ContentAnalysis scores and AEO_* SeoIssues on audit runs. Scores are
 * internal readiness heuristics (see AEO_SCORE_DISCLAIMER).
 */
@Injectable()
export class AeoService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  private async evaluateAll(organizationId: string, actorId: string, websiteId: string) {
    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const pages = await this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: { id: true, url: true, title: true, h1: true, headings: true, wordCount: true, contentSignals: true },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: 5_000,
      });
      const pageIds = pages.map((p) => p.id);
      const targets =
        pageIds.length > 0
          ? await this.prisma.tenant.keywordTarget.findMany({
              where: { pageId: { in: pageIds } },
              include: { keyword: { select: { intent: true } } },
              take: 5_000,
            })
          : [];
      return { pages, targets };
    });

    const intentsByPage = new Map<string, string[]>();
    for (const target of data.targets) {
      const list = intentsByPage.get(target.pageId) ?? [];
      list.push(target.keyword.intent);
      intentsByPage.set(target.pageId, list);
    }

    return data.pages.map((page) =>
      evaluateAeoPage({
        pageId: page.id,
        url: page.url,
        title: page.title,
        h1: page.h1,
        headings: Array.isArray(page.headings)
          ? (page.headings as Array<{ level: number; text: string }>).filter(
              (h) => typeof h?.level === "number" && typeof h?.text === "string",
            )
          : [],
        wordCount: page.wordCount,
        signals: parseSignals(page.contentSignals),
        targetIntents: intentsByPage.get(page.id) ?? [],
      }),
    );
  }

  /** Live evaluation overview (no persistence). */
  async overview(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const evaluations = await this.evaluateAll(organizationId, actorId, websiteId);
    const avgScore =
      evaluations.length > 0
        ? Math.round(evaluations.reduce((sum, e) => sum + e.score, 0) / evaluations.length)
        : 0;
    return {
      websiteId,
      totalPages: evaluations.length,
      averageScore: avgScore,
      disclaimer: AEO_SCORE_DISCLAIMER,
      pages: evaluations,
    };
  }

  /** Runs the AEO audit: persists ContentAnalysis scores + AEO_* SeoIssue rows. */
  async runAudit(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const evaluations = await this.evaluateAll(organizationId, actorId, websiteId);

    const issuesCreated = await this.prisma.withOrganization(organizationId, actorId, async () => {
      // Refresh ContentAnalysis scores per page, batched: one findMany for
      // pages + one for existing analyses (no per-page queries), then
      // createMany for new rows + parallel updates for existing ones.
      const pageIds = evaluations.map((e) => e.pageId);
      const [pages, existingAnalyses] = await Promise.all([
        this.prisma.tenant.websitePage.findMany({
          where: { id: { in: pageIds } },
          select: { id: true, wordCount: true, headings: true },
        }),
        this.prisma.tenant.contentAnalysis.findMany({
          where: { pageId: { in: pageIds } },
          select: { id: true, pageId: true },
        }),
      ]);
      const pageById = new Map(pages.map((pg) => [pg.id, pg]));
      const existingByPageId = new Map(existingAnalyses.map((a) => [a.pageId, a]));
      const analysesToCreate = [];
      const analysesToUpdate: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const evaluation of evaluations) {
        const page = pageById.get(evaluation.pageId);
        const analysisData = {
          organizationId,
          websiteId,
          pageId: evaluation.pageId,
          wordCount: page?.wordCount ?? 0,
          headingStructure: page?.headings ?? [],
          aeoScore: evaluation.score,
          recommendations: evaluation.issues.map((i) => ({ type: i.type, title: i.title })),
          analyzedAt: new Date(),
        };
        const existing = existingByPageId.get(evaluation.pageId);
        if (existing) {
          analysesToUpdate.push({ id: existing.id, data: analysisData as Record<string, unknown> });
        } else {
          analysesToCreate.push(analysisData);
        }
      }
      await Promise.all([
        ...(analysesToCreate.length > 0
          ? [this.prisma.tenant.contentAnalysis.createMany({ data: analysesToCreate as never, skipDuplicates: true })]
          : []),
        ...analysesToUpdate.map((u) =>
          this.prisma.tenant.contentAnalysis.update({ where: { id: u.id }, data: u.data as never }),
        ),
      ]);

      await this.prisma.tenant.seoIssue.deleteMany({
        where: { websiteId, status: "OPEN", type: { in: [...AEO_ISSUE_TYPES] } },
      });
      const drafts = evaluations.flatMap((e) => e.issues.map((issue) => ({ pageId: e.pageId, issue })));
      if (drafts.length === 0) return 0;
      const created = await this.prisma.tenant.seoIssue.createMany({
        data: drafts.map(({ pageId, issue }) => ({
          organizationId,
          websiteId,
          pageId,
          type: issue.type,
          category: issue.category,
          severity: issue.severity,
          title: issue.title,
          description: issue.description,
          technicalProof: issue.technicalProof,
          solution: issue.solution,
          ...(issue.impact ? { impact: issue.impact } : {}),
          ...(issue.effort ? { effort: issue.effort } : {}),
        })),
        skipDuplicates: true,
      });
      return created.count;
    });

    const avgScore =
      evaluations.length > 0
        ? Math.round(evaluations.reduce((sum, e) => sum + e.score, 0) / evaluations.length)
        : 0;
    return { websiteId, pagesEvaluated: evaluations.length, averageScore: avgScore, issuesCreated, disclaimer: AEO_SCORE_DISCLAIMER };
  }
}
