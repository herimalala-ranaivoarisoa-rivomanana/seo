/** Keyword Research MCP tools: search, deterministic intent classification, grouping, opportunities. */

import { z } from "zod";
import type { ToolDefinition } from "../types.js";
import { zodToJsonSchema } from "../types.js";
import { tenantPrisma, withToolDb } from "./_db.js";

const ProjectIdSchema = z.string().cuid();
const LimitSchema = z.coerce.number().int().min(1).max(500).default(100);
const IntentEnum = z.enum(["INFORMATIONAL", "NAVIGATIONAL", "COMMERCIAL", "TRANSACTIONAL"]);

const searchInput = z.object({
  projectId: ProjectIdSchema.describe("Project owning the keywords"),
  search: z.string().max(200).optional().describe("Substring filter on the term"),
  intent: IntentEnum.optional(),
  limit: LimitSchema,
});
const searchOutput = z.object({
  keywords: z.array(z.object({
    id: z.string(), term: z.string(), intent: z.string(), volume: z.number().nullable(),
    difficulty: z.number().nullable(), cpc: z.number().nullable(),
    groups: z.array(z.string()), targetCount: z.number(),
  })),
  total: z.number(),
  message: z.string(),
});

const classifyInput = z.object({ term: z.string().trim().min(1).max(300).describe("Keyword term to classify") });
const classifyOutput = z.object({
  term: z.string(), intent: IntentEnum, confidence: z.number(), rationale: z.string(), signals: z.array(z.string()),
});

const groupInput = z.object({
  projectId: ProjectIdSchema.describe("Project owning the group"),
  name: z.string().trim().min(1).max(120).describe("Group name"),
  keywordIds: z.array(z.string().cuid()).min(1).max(500).describe("Keyword ids to add"),
});
const groupOutput = z.object({
  groupId: z.string(), groupName: z.string(), added: z.number(), skipped: z.number(), message: z.string(),
});

const opportunitiesInput = z.object({
  projectId: ProjectIdSchema,
  minVolume: z.coerce.number().int().min(0).default(100),
  maxDifficulty: z.coerce.number().int().min(0).max(100).default(70),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const opportunitiesOutput = z.object({
  opportunities: z.array(z.object({
    keywordId: z.string(), term: z.string(), intent: z.string(),
    volume: z.number().nullable(), difficulty: z.number().nullable(),
    opportunityScore: z.number(), reason: z.string(),
  })),
  total: z.number(),
  message: z.string(),
});

/** Deterministic intent heuristic (transparent signals; no model call, no fabrication). */
export function classifyIntentHeuristic(term: string): { intent: z.infer<typeof IntentEnum>; confidence: number; rationale: string; signals: string[] } {
  const t = term.toLowerCase();
  const signals: string[] = [];
  const has = (re: RegExp, label: string) => {
    if (re.test(t)) signals.push(label);
  };
  has(/\b(login|log in|sign in|signin|official website|official site|homepage)\b/, "navigation wording");
  has(/\b(buy|purchase|order now|add to cart|checkout|coupon|discount code|promo code|cheap|price|pricing|cost|near me)\b/, "transaction wording");
  has(/\b(best|top \d+|reviews?|vs\.?|versus|comparison|compare|alternatives?|pros and cons)\b/, "comparison/evaluation wording");
  has(/\bhow\b|\bwhat\b|\bwhy\b|\bwhen\b|\bwhere\b|\bwho\b|\bguide\b|\btutorial\b|\bmeaning\b|\bdefinition\b/, "question/learning wording");

  if (signals.includes("transaction wording")) {
    return { intent: "TRANSACTIONAL", confidence: 0.8, rationale: "The term contains purchase/pricing wording, signalling a user ready to transact.", signals };
  }
  if (signals.includes("navigation wording") && signals.length === 1) {
    return { intent: "NAVIGATIONAL", confidence: 0.75, rationale: "The term looks like a brand/navigation query rather than a research question.", signals };
  }
  if (signals.includes("comparison/evaluation wording")) {
    return { intent: "COMMERCIAL", confidence: 0.75, rationale: "The term compares or evaluates options before a decision.", signals };
  }
  if (signals.length === 0) {
    return { intent: "INFORMATIONAL", confidence: 0.6, rationale: "No strong transactional/commercial/navigation signals; treated as an informational research query (default).", signals: ["default informational"] };
  }
  return { intent: "INFORMATIONAL", confidence: 0.7, rationale: "Question/learning wording indicates an informational need.", signals };
}

export const keywordTools: ToolDefinition[] = [
  {
    name: "search_keywords",
    description: "Searches tracked keywords of a project (term substring + intent filters) with groups and target counts.",
    scope: "read",
    requiredPermissions: ["keyword:read"],
    inputSchema: searchInput,
    outputSchema: searchOutput,
    inputJsonSchema: zodToJsonSchema(searchInput),
    async handler(input, context) {
      const { projectId, search, intent, limit } = input as z.infer<typeof searchInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = await prisma.keyword.findMany({
          where: {
            projectId,
            ...(intent ? { intent } : {}),
            ...(search ? { term: { contains: search, mode: "insensitive" as const } } : {}),
          },
          orderBy: [{ volume: "desc" }, { createdAt: "desc" }],
          take: limit,
          include: {
            groups: { include: { group: { select: { name: true } } } },
            targets: { select: { id: true } },
          },
        });
        const keywords = rows.map((k) => ({
          id: k.id, term: k.term, intent: k.intent, volume: k.volume, difficulty: k.difficulty, cpc: k.cpc,
          groups: k.groups.map((g) => g.group.name),
          targetCount: k.targets.length,
        }));
        return { ok: true, data: { keywords, total: keywords.length, message: `${keywords.length} keyword(s) found` } };
      });
    },
  },
  {
    name: "classify_intent",
    description: "Classifies a keyword term into search intent with a transparent rule-based heuristic (no model call).",
    scope: "read",
    requiredPermissions: ["keyword:read"],
    inputSchema: classifyInput,
    outputSchema: classifyOutput,
    inputJsonSchema: zodToJsonSchema(classifyInput),
    async handler(input) {
      const { term } = input as z.infer<typeof classifyInput>;
      const result = classifyIntentHeuristic(term);
      return { ok: true, data: { term, ...result } };
    },
  },
  {
    name: "group_keywords",
    description: "Creates or reuses a keyword group and adds the given keywords to it (tenant-scoped write).",
    scope: "write",
    requiredPermissions: ["keyword:update"],
    inputSchema: groupInput,
    outputSchema: groupOutput,
    inputJsonSchema: zodToJsonSchema(groupInput),
    async handler(input, context) {
      const { projectId, name, keywordIds } = input as z.infer<typeof groupInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const keywords = await prisma.keyword.findMany({
          where: { projectId, id: { in: keywordIds } },
          select: { id: true },
        });
        if (keywords.length === 0) return { ok: false, error: "No matching keywords found for this project" };
        const existing = await prisma.keywordGroup.findFirst({ where: { projectId, name }, select: { id: true } });
        const group = existing
          ? existing
          : await prisma.keywordGroup.create({
              data: { organizationId: context.organizationId, projectId, name },
              select: { id: true },
            });
        const validIds = keywords.map((k) => k.id);
        const before = await prisma.keywordGroupKeyword.count({ where: { groupId: group.id, keywordId: { in: validIds } } });
        await prisma.keywordGroupKeyword.createMany({
          data: validIds.map((keywordId) => ({ organizationId: context.organizationId, groupId: group.id, keywordId })),
          skipDuplicates: true,
        });
        const added = keywords.length - before;
        return {
          ok: true,
          data: {
            groupId: group.id,
            groupName: name,
            added,
            skipped: before,
            message: `Group '${name}': ${added} added, ${before} already present`,
          },
        };
      });
    },
  },
  {
    name: "get_keyword_opportunities",
    description: "Surfaces keyword opportunities: sufficient volume with low difficulty, missing a target page, or at striking distance (position 4–15).",
    scope: "read",
    requiredPermissions: ["keyword:read"],
    inputSchema: opportunitiesInput,
    outputSchema: opportunitiesOutput,
    inputJsonSchema: zodToJsonSchema(opportunitiesInput),
    async handler(input, context) {
      const { projectId, minVolume, maxDifficulty, limit } = input as z.infer<typeof opportunitiesInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const rows = await prisma.keyword.findMany({
          where: {
            projectId,
            volume: { gte: minVolume },
            OR: [{ difficulty: { lte: maxDifficulty } }, { difficulty: null }],
          },
          orderBy: { volume: "desc" },
          take: 500,
          include: {
            targets: { select: { id: true }, take: 1 },
            rankings: { orderBy: { checkedAt: "desc" }, take: 1, select: { position: true } },
          },
        });
        const opportunities = rows
          .map((k) => {
            const position = k.rankings[0]?.position ?? null;
            const reasons: string[] = [];
            if (k.targets.length === 0) reasons.push("no target page assigned");
            if (position !== null && position >= 4 && position <= 15) reasons.push(`striking distance (position ${position})`);
            const difficulty = k.difficulty ?? 50;
            const score = Math.round(((k.volume ?? 0) / Math.max(difficulty, 1)) * 10) / 10;
            return {
              keywordId: k.id, term: k.term, intent: k.intent, volume: k.volume, difficulty: k.difficulty,
              opportunityScore: score,
              reason: reasons.length > 0 ? reasons.join("; ") : "volume/difficulty fit",
              qualifies: reasons.length > 0 || (k.targets.length === 0),
            };
          })
          .filter((o) => o.qualifies)
          .sort((a, b) => b.opportunityScore - a.opportunityScore)
          .slice(0, limit)
          .map(({ qualifies: _q, ...rest }) => rest);
        return { ok: true, data: { opportunities, total: opportunities.length, message: `${opportunities.length} opportunit${opportunities.length === 1 ? "y" : "ies"} (volume ≥ ${minVolume}, difficulty ≤ ${maxDifficulty})` } };
      });
    },
  },
];
