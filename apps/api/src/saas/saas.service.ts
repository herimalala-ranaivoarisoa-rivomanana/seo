import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { classifyPageType } from "../common/seo/page-classifier.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  detectCannibalization,
  evaluateIntentMapping,
  type EvaluatedIntentMapping,
  type IntentMappingEntry,
} from "./saas-rules.js";

const SAAS_ISSUE_TYPES = ["SAAS_MISSING_PRICING_PAGE", "SAAS_MISSING_COMMERCIAL_PAGE", "SAAS_INTENT_MISMATCH", "SAAS_CANNIBALIZATION"] as const;

/**
 * SaaS SEO engine (Module 3): page-type classification for SaaS page kinds,
 * the Keyword → Intent → Target Page → Conversion Goal mapping system,
 * and gap detection (missing pricing/comparison pages, intent mismatches,
 * keyword cannibalization).
 */
@Injectable()
export class SaasService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  private async assertProject(organizationId: string, actorId: string, projectId: string) {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
    return project;
  }

  /** Classifies pages (in-memory) without persisting. */
  private async classifyLive(organizationId: string, actorId: string, websiteId: string) {
    const pages = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.websitePage.findMany({
        where: { websiteId },
        select: { id: true, url: true, title: true, h1: true, pageType: true },
        orderBy: [{ depth: "asc" }, { url: "asc" }],
        take: 5_000,
      }),
    );
    return pages.map((page) => ({ ...page, classification: classifyPageType(page) }));
  }

  /** Builds intent-mapping entries for all keywords of a project (targets joined). */
  private async buildIntentEntries(organizationId: string, actorId: string, projectId: string): Promise<IntentMappingEntry[]> {
    const keywords = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.keyword.findMany({
        where: { projectId },
        include: {
          targets: {
            include: { page: { select: { id: true, url: true, title: true, h1: true, pageType: true } } },
          },
        },
        orderBy: { term: "asc" },
        take: 5_000,
      }),
    );
    const entries: IntentMappingEntry[] = [];
    for (const keyword of keywords) {
      if (keyword.targets.length === 0) {
        entries.push({
          keywordId: keyword.id,
          term: keyword.term,
          intent: keyword.intent,
          targetPageId: null,
          targetUrl: null,
          pageType: null,
          role: null,
        });
        continue;
      }
      for (const target of keyword.targets) {
        const pageType =
          target.page.pageType !== "UNKNOWN"
            ? target.page.pageType
            : classifyPageType(target.page).pageType;
        entries.push({
          keywordId: keyword.id,
          term: keyword.term,
          intent: keyword.intent,
          targetPageId: target.pageId,
          targetUrl: target.page.url,
          pageType,
          role: target.role,
        });
      }
    }
    return entries;
  }

  /** Keyword → Intent → Target Page → Conversion Goal matrix for a project. */
  async intentMap(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const entries = await this.buildIntentEntries(organizationId, actorId, projectId);
    const evaluated: EvaluatedIntentMapping[] = entries.map(evaluateIntentMapping);
    const cannibalization = detectCannibalization(entries);
    return {
      projectId,
      entries: evaluated,
      cannibalization,
      summary: {
        totalMappings: evaluated.length,
        mismatches: evaluated.filter((e) => e.mismatch).length,
        unmapped: evaluated.filter((e) => e.targetPageId === null).length,
        cannibalizationGroups: cannibalization.length,
      },
    };
  }

  /** SaaS overview: live page-type distribution + mapping gaps for one website. */
  async overview(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const pages = await this.classifyLive(organizationId, actorId, websiteId);
    const byType: Record<string, number> = {};
    for (const page of pages) {
      const type = page.classification.pageType;
      byType[type] = (byType[type] ?? 0) + 1;
    }
    const present = new Set(Object.keys(byType));
    const gaps: Array<{ type: string; severity: string; explanation: string }> = [];
    if (!present.has("PRICING")) {
      gaps.push({ type: "SAAS_MISSING_PRICING_PAGE", severity: "HIGH", explanation: "No Pricing page detected — transactional queries have no landing page." });
    }
    if (!present.has("COMPARISON") && !present.has("ALTERNATIVE")) {
      gaps.push({ type: "SAAS_MISSING_COMMERCIAL_PAGE", severity: "HIGH", explanation: "No Comparison/Alternative page detected — commercial investigation queries are unanswered." });
    }
    if (!present.has("FEATURE")) {
      gaps.push({ type: "SAAS_MISSING_FEATURE_PAGE", severity: "MEDIUM", explanation: "No dedicated Feature page detected." });
    }
    if (!present.has("DOCUMENTATION")) {
      gaps.push({ type: "SAAS_MISSING_DOCUMENTATION_PAGE", severity: "LOW", explanation: "No Documentation/Help section detected — informational/support intent may be unserved." });
    }
    return {
      websiteId,
      projectId: website.projectId,
      totalPages: pages.length,
      byType,
      gaps,
    };
  }

  /** Persists page classifications and SAAS_* issues for one website. */
  async runAudit(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.assertWebsite(organizationId, actorId, websiteId);
    const pages = await this.classifyLive(organizationId, actorId, websiteId);

    await this.prisma.withOrganization(organizationId, actorId, async () => {
      for (const page of pages) {
        if (page.pageType !== page.classification.pageType) {
          await this.prisma.tenant.websitePage.update({
            where: { id: page.id },
            data: { pageType: page.classification.pageType },
          }).catch(() => undefined);
        }
      }
    });

    const present = new Set(pages.map((p) => p.classification.pageType));
    const drafts: Array<{ pageId: string | null; type: string; title: string; description: string; technicalProof: Record<string, unknown>; solution: string }> = [];

    if (!present.has("PRICING")) {
      drafts.push({
        pageId: null,
        type: "SAAS_MISSING_PRICING_PAGE",
        title: "No Pricing page detected",
        description:
          "No page classified as Pricing was found. Pricing pages capture transactional, ready-to-buy searches — without one this intent has no landing page.",
        technicalProof: { websiteUrl: website.url, pageTypesPresent: [...present] },
        solution: "Publish a Pricing page (plans, tiers, FAQ, CTAs) and target transactional keywords at it via the intent map.",
      });
    }
    if (!present.has("COMPARISON") && !present.has("ALTERNATIVE")) {
      drafts.push({
        pageId: null,
        type: "SAAS_MISSING_COMMERCIAL_PAGE",
        title: "No Comparison/Alternative page detected",
        description:
          "No page classified as Comparison or Alternative was found. “X vs Y” and “best X alternatives” queries are high-intent commercial searches currently unanswered.",
        technicalProof: { websiteUrl: website.url, pageTypesPresent: [...present] },
        solution: "Publish honest comparison pages vs the top 2–3 competitors/alternatives and map commercial keywords to them.",
      });
    }

    const entries = await this.buildIntentEntries(organizationId, actorId, website.projectId);
    const websitePageIds = new Set(pages.map((p) => p.id));
    for (const entry of entries) {
      if (!entry.targetPageId || !websitePageIds.has(entry.targetPageId)) continue;
      const evaluated = evaluateIntentMapping(entry);
      if (evaluated.mismatch) {
        drafts.push({
          pageId: entry.targetPageId,
          type: "SAAS_INTENT_MISMATCH",
          title: `Intent mismatch: “${entry.term}” (${entry.intent.toLowerCase()}) → ${entry.pageType} page`,
          description: evaluated.mismatchReason ?? "Keyword intent does not match the target page type.",
          technicalProof: { term: entry.term, intent: entry.intent, pageType: entry.pageType, targetUrl: entry.targetUrl },
          solution: "Retarget the keyword to a page type that satisfies its intent (see intent map), or adjust the page's purpose/content.",
        });
      }
    }
    for (const group of detectCannibalization(entries)) {
      if (group.pageId && !websitePageIds.has(group.pageId)) continue;
      drafts.push({
        pageId: group.pageId,
        type: "SAAS_CANNIBALIZATION",
        title: `Keyword cannibalization (${group.kind})`,
        description: group.description,
        technicalProof: { terms: group.terms, keywordIds: group.keywordIds, intent: group.intent },
        solution: "Choose one PRIMARY keyword per page/intent; retarget or merge the competing keywords.",
      });
    }

    const issuesCreated = await this.prisma.withOrganization(organizationId, actorId, async () => {
      await this.prisma.tenant.seoIssue.deleteMany({
        where: { websiteId, status: "OPEN", type: { in: [...SAAS_ISSUE_TYPES] } },
      });
      if (drafts.length === 0) return 0;
      const created = await this.prisma.tenant.seoIssue.createMany({
        data: drafts.map((draft) => ({
          organizationId,
          websiteId,
          ...(draft.pageId ? { pageId: draft.pageId } : {}),
          type: draft.type,
          category: "TECHNICAL" as const,
          severity: "MEDIUM" as const,
          title: draft.title,
          description: draft.description,
          technicalProof: draft.technicalProof,
          solution: draft.solution,
        })),
        skipDuplicates: true,
      });
      return created.count;
    });

    const byType: Record<string, number> = {};
    for (const page of pages) byType[page.classification.pageType] = (byType[page.classification.pageType] ?? 0) + 1;
    return { websiteId, pagesByType: byType, issuesCreated };
  }
}
