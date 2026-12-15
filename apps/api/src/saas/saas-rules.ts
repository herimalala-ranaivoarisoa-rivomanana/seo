/**
 * SaaS SEO rules (Module 3) — pure intent-mapping and cannibalization logic.
 * The mapping model is Keyword → Search Intent → Target Page → Conversion Goal.
 */

export type SaasIntent = "INFORMATIONAL" | "NAVIGATIONAL" | "COMMERCIAL" | "TRANSACTIONAL";

export const INTENT_CONVERSION_GOALS: Record<SaasIntent, string> = {
  TRANSACTIONAL: "Signup / Purchase",
  COMMERCIAL: "Trial / Demo request",
  NAVIGATIONAL: "Login / App activation",
  INFORMATIONAL: "Content engagement → Lead",
};

/** Page types that can satisfy each intent without a mismatch. */
export const INTENT_EXPECTED_PAGE_TYPES: Record<SaasIntent, string[]> = {
  TRANSACTIONAL: ["PRICING", "PRODUCT", "FEATURE", "HOMEPAGE", "COLLECTION", "CATEGORY"],
  COMMERCIAL: ["COMPARISON", "ALTERNATIVE", "PRICING", "FEATURE", "PRODUCT", "SOLUTION"],
  NAVIGATIONAL: ["HOMEPAGE", "PRODUCT", "FEATURE"],
  INFORMATIONAL: ["BLOG", "DOCUMENTATION", "USE_CASE", "FEATURE", "SOLUTION", "INDUSTRY", "OTHER"],
};

export interface IntentMappingEntry {
  keywordId: string;
  term: string;
  intent: SaasIntent;
  targetPageId: string | null;
  targetUrl: string | null;
  pageType: string | null;
  role: string | null;
}

export interface EvaluatedIntentMapping extends IntentMappingEntry {
  conversionGoal: string;
  mismatch: boolean;
  mismatchReason: string | null;
}

/** Evaluates one keyword → intent → page → goal mapping row. */
export function evaluateIntentMapping(entry: IntentMappingEntry): EvaluatedIntentMapping {
  const conversionGoal = INTENT_CONVERSION_GOALS[entry.intent];
  if (!entry.targetPageId) {
    return {
      ...entry,
      conversionGoal,
      mismatch: false,
      mismatchReason: "No target page mapped yet — assign a PRIMARY page so this keyword has a landing page.",
    };
  }
  const expected = INTENT_EXPECTED_PAGE_TYPES[entry.intent];
  const mismatch = entry.pageType !== null && !expected.includes(entry.pageType);
  return {
    ...entry,
    conversionGoal,
    mismatch,
    mismatchReason: mismatch
      ? `${entry.intent.toLowerCase()} intent targets a ${entry.pageType} page — expected one of: ${expected.join(", ")}. Retarget the keyword or adjust the page type/content.`
      : null,
  };
}

export interface CannibalizationGroup {
  kind: "same-page-same-intent" | "same-term-different-pages";
  pageId: string | null;
  intent: SaasIntent | null;
  keywordIds: string[];
  terms: string[];
  description: string;
}

/** Normalizes a term into a sorted-token key for duplicate-term detection. */
export function normalizedTermKey(term: string): string {
  const tokens = term.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return [...new Set(tokens)].sort().join(" ");
}

/**
 * Detects keyword cannibalization in mapping entries:
 * 1) ≥2 keywords of the same intent PRIMARY-targeting the same page;
 * 2) the same normalized term targeting different pages.
 */
export function detectCannibalization(entries: IntentMappingEntry[]): CannibalizationGroup[] {
  const groups: CannibalizationGroup[] = [];

  const byPageIntent = new Map<string, IntentMappingEntry[]>();
  for (const entry of entries) {
    if (!entry.targetPageId || entry.role !== "PRIMARY") continue;
    const key = `${entry.targetPageId}|${entry.intent}`;
    const list = byPageIntent.get(key) ?? [];
    list.push(entry);
    byPageIntent.set(key, list);
  }
  for (const [, list] of byPageIntent) {
    if (list.length < 2) continue;
    const first = list[0] as IntentMappingEntry;
    groups.push({
      kind: "same-page-same-intent",
      pageId: first.targetPageId,
      intent: first.intent,
      keywordIds: list.map((e) => e.keywordId),
      terms: list.map((e) => e.term),
      description: `${list.length} ${first.intent.toLowerCase()} keywords primary-target the same page (${first.targetUrl ?? first.targetPageId}) — they compete against each other. Consolidate onto one primary keyword per intent per page.`,
    });
  }

  const byTerm = new Map<string, IntentMappingEntry[]>();
  for (const entry of entries) {
    if (!entry.targetPageId) continue;
    const key = normalizedTermKey(entry.term);
    if (key.length === 0) continue;
    const list = byTerm.get(key) ?? [];
    list.push(entry);
    byTerm.set(key, list);
  }
  for (const [key, list] of byTerm) {
    const distinctPages = new Set(list.map((e) => e.targetPageId));
    if (distinctPages.size < 2) continue;
    groups.push({
      kind: "same-term-different-pages",
      pageId: null,
      intent: null,
      keywordIds: list.map((e) => e.keywordId),
      terms: list.map((e) => e.term),
      description: `The term “${key}” targets ${distinctPages.size} different pages — split signals confuse crawlers. Pick one canonical PRIMARY target (others become SECONDARY or are retargeted).`,
    });
  }
  return groups;
}
