/**
 * AEO (Answer Engine Optimization) readiness rules (Module 4) — pure functions.
 *
 * Scores are INTERNAL READINESS HEURISTICS (direct-answer clarity, Q&A
 * structure, definitions, lists/tables, citations/trust, intent coverage).
 * They are explicitly NOT guaranteed AI citation rules: AI engines weigh
 * many opaque signals, and this score only estimates how extractable and
 * answer-ready the content is.
 */

export const AEO_SCORE_DISCLAIMER =
  "Internal AEO readiness heuristic — estimates how directly extractable and answer-ready this content is. It is NOT a guaranteed AI citation rule: generative engines use opaque, varying criteria.";

export type AeoSeverity = "HIGH" | "MEDIUM" | "LOW" | "INFO";

export interface AeoIssueDraft {
  type: string;
  category: "ONPAGE" | "TECHNICAL";
  severity: AeoSeverity;
  title: string;
  description: string;
  technicalProof: Record<string, unknown>;
  solution: string;
  impact?: string;
  effort?: "LOW" | "MEDIUM" | "HIGH";
}

export const AEO_ISSUE_TYPES = [
  "AEO_NO_DIRECT_ANSWER",
  "AEO_NO_QA_BLOCKS",
  "AEO_NO_DEFINITION",
  "AEO_NO_STRUCTURED_CONTENT",
  "AEO_WEAK_CITATIONS",
  "AEO_NO_TRUST_SIGNALS",
  "AEO_INTENT_MISMATCH",
  "AEO_THIN_ANSWER",
  "AEO_NO_FAQ_SCHEMA",
] as const;

export interface ContentSignalsInput {
  qnaBlocks?: number | undefined;
  definitionCount?: number | undefined;
  listCount?: number | undefined;
  tableCount?: number | undefined;
  citationCount?: number | undefined;
  questionHeadings?: string[] | undefined;
  hasAuthorOrDate?: boolean | undefined;
  faqSchemaPresent?: boolean | undefined;
}

export interface AeoPageInput {
  pageId: string;
  url: string;
  title: string | null;
  h1: string | null;
  headings: Array<{ level: number; text: string }>;
  wordCount: number;
  signals: ContentSignalsInput;
  /** Keyword intents targeting this page (PRIMARY/SECONDARY). */
  targetIntents?: string[];
}

export interface AeoBreakdown {
  directAnswer: number; // 0-25
  qaBlocks: number; // 0-20
  definitions: number; // 0-15
  structuredContent: number; // 0-15 (lists + tables)
  citationsTrust: number; // 0-15
  intentCoverage: number; // 0-10
}

export interface AeoEvaluation {
  pageId: string;
  url: string;
  score: number;
  breakdown: AeoBreakdown;
  issues: AeoIssueDraft[];
  disclaimer: string;
}

const QUESTION_START = /^(how|what|why|when|where|who|which|can|do|does|is|are)\b/i;

function num(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Evaluates answer-readiness for one page and returns score + issues. */
export function evaluateAeoPage(input: AeoPageInput): AeoEvaluation {
  const issues: AeoIssueDraft[] = [];
  const push = (draft: AeoIssueDraft) => issues.push(draft);
  const signals = input.signals;
  const qnaBlocks = num(signals.qnaBlocks);
  const definitionCount = num(signals.definitionCount);
  const listCount = num(signals.listCount);
  const tableCount = num(signals.tableCount);
  const citationCount = num(signals.citationCount);
  const questionHeadings = signals.questionHeadings ?? [];
  const hasQuestionHeading =
    questionHeadings.length > 0 ||
    input.headings.some((h) => /\?\s*$/.test(h.text) || QUESTION_START.test(h.text));

  // --- direct answer (25): a definition or question-form heading near the top ---
  const hasDefinition = definitionCount > 0;
  const directAnswer = (hasDefinition ? 15 : 0) + (hasQuestionHeading ? 10 : 0);
  if (!hasDefinition && !hasQuestionHeading) {
    push({
      type: "AEO_NO_DIRECT_ANSWER",
      category: "ONPAGE",
      severity: "HIGH",
      title: "No direct answer or definition found",
      description:
        "Generative answer engines extract passages that directly answer the query. This page has no detectable definition sentence and no question-form heading, so there is no clean passage to quote.",
      technicalProof: { url: input.url, definitionCount, questionHeadings },
      solution:
        "Open with a concise answer: one or two sentences that define/address the topic directly (e.g. “X is …”), ideally under a question-form H2 that mirrors the search query.",
      impact: "High — the page is hard for answer engines to extract verbatim.",
      effort: "LOW",
    });
  } else if (!hasDefinition) {
    push({
      type: "AEO_NO_DEFINITION",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: "No concise definition sentence detected",
      description:
        "No definitional sentence (“X is/are …”) was detected. A crisp definition early in the page is one of the most quotable passage types for answer engines.",
      technicalProof: { url: input.url, definitionCount },
      solution: "Add a one-sentence definition in the first paragraph under the H1.",
      effort: "LOW",
    });
  }

  // --- Q&A blocks (20) ---
  const qaScore = Math.min(20, qnaBlocks * 7);
  if (qnaBlocks === 0) {
    push({
      type: "AEO_NO_QA_BLOCKS",
      category: "ONPAGE",
      severity: "HIGH",
      title: "No question-and-answer blocks detected",
      description:
        "No question-form headings were found. Q&A-style headings map directly onto how people (and AI engines) phrase questions, making the answers easy to lift verbatim.",
      technicalProof: { url: input.url, qnaBlocks, questionHeadings },
      solution: "Restructure key sections as question headings (“How does X work?”, “How much does Y cost?”) each followed by a concise 2–4 sentence answer.",
      impact: "High — misses the dominant answer-extraction pattern.",
      effort: "MEDIUM",
    });
  } else if (qnaBlocks > 0 && !signals.faqSchemaPresent) {
    push({
      type: "AEO_NO_FAQ_SCHEMA",
      category: "ONPAGE",
      severity: "LOW",
      title: "Q&A content without FAQPage schema",
      description:
        "Question-form headings exist but no FAQPage structured data was detected on this page. Schema does not guarantee citation, but it removes ambiguity about which text is the answer.",
      technicalProof: { url: input.url, qnaBlocks },
      solution: "Add FAQPage JSON-LD mirroring the visible Q&A pairs exactly.",
      effort: "LOW",
    });
  }

  // --- definitions (15) / structured content (15) ---
  const definitionScore = Math.min(15, definitionCount * 5);
  const structuredScore = Math.min(15, listCount * 5 + tableCount * 5);
  if (listCount === 0 && tableCount === 0) {
    push({
      type: "AEO_NO_STRUCTURED_CONTENT",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: "No lists or comparison tables",
      description:
        "No substantive lists or tables were detected. Lists and tables are highly extractable units (steps, pros/cons, feature comparisons) that answer engines prefer to quote.",
      technicalProof: { url: input.url, listCount, tableCount },
      solution: "Convert key content into a short list (steps/pros-cons/features) and, where comparisons matter, a table.",
      effort: "LOW",
    });
  }

  // --- citations & trust (15) ---
  const citationsScore = Math.min(10, citationCount * 3);
  const trustScore = signals.hasAuthorOrDate ? 5 : 0;
  if (citationCount === 0) {
    push({
      type: "AEO_WEAK_CITATIONS",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: "No external citations or sources",
      description:
        "This page links to no external sources. Pages that cite primary sources are easier for answer engines to trust and re-cite; uncited claims are weaker candidates.",
      technicalProof: { url: input.url, citationCount },
      solution: "Cite primary sources (studies, standards, official docs) inline with factual claims where relevant.",
      effort: "LOW",
    });
  }
  if (!signals.hasAuthorOrDate) {
    push({
      type: "AEO_NO_TRUST_SIGNALS",
      category: "ONPAGE",
      severity: "LOW",
      title: "No author or publication-date signal",
      description:
        "No author byline or publish/update date was detected. Trust signals help answer engines judge credibility, especially for YMYL-adjacent topics.",
      technicalProof: { url: input.url, hasAuthorOrDate: false },
      solution: "Add visible author information and a publish/last-updated date (with matching schema where applicable).",
      effort: "LOW",
    });
  }

  // --- intent coverage (10) ---
  const intents = new Set((input.targetIntents ?? []).map((i) => i.toUpperCase()));
  let intentScore = 5; // neutral baseline when no targeted intents are known
  if (intents.has("INFORMATIONAL")) {
    intentScore = qnaBlocks > 0 || hasDefinition ? 10 : 2;
    if (qnaBlocks === 0 && !hasDefinition) {
      push({
        type: "AEO_INTENT_MISMATCH",
        category: "ONPAGE",
        severity: "HIGH",
        title: "Informational intent targeted but page has no Q&A/definition content",
        description:
          "Keywords with informational intent target this page, yet it contains neither question-form headings nor a definition — the shape informational answer engines extract.",
        technicalProof: { url: input.url, targetIntents: [...intents] },
        solution: "Reshape the top of the page around the targeted questions: definition first, then Q&A sections.",
        effort: "MEDIUM",
      });
    }
  } else if (intents.has("COMMERCIAL")) {
    intentScore = tableCount > 0 || listCount > 0 ? 10 : 4;
    if (tableCount === 0 && listCount === 0) {
      push({
        type: "AEO_INTENT_MISMATCH",
        category: "ONPAGE",
        severity: "MEDIUM",
        title: "Commercial intent targeted but no comparison structure",
        description:
          "Commercial-intent keywords target this page, but it has no comparison table or structured list — the formats comparison queries extract best.",
        technicalProof: { url: input.url, targetIntents: [...intents], tableCount, listCount },
        solution: "Add a comparison table (features/pricing) or a structured shortlist for the evaluated options.",
        effort: "MEDIUM",
      });
    }
  }

  if (input.wordCount > 0 && input.wordCount < 200) {
    push({
      type: "AEO_THIN_ANSWER",
      category: "ONPAGE",
      severity: "MEDIUM",
      title: `Thin answer content (${input.wordCount} words)`,
      description:
        "The page is very short. Answer engines need enough substance to extract a reliable passage; a fuller answer (without padding) is easier to cite.",
      technicalProof: { url: input.url, wordCount: input.wordCount },
      solution: "Expand the core answer with the definition, key steps and one or two concrete examples.",
      effort: "MEDIUM",
    });
  }

  const breakdown: AeoBreakdown = {
    directAnswer,
    qaBlocks: qaScore,
    definitions: definitionScore,
    structuredContent: structuredScore,
    citationsTrust: citationsScore + trustScore,
    intentCoverage: intentScore,
  };
  const score = Math.max(
    0,
    Math.min(
      100,
      breakdown.directAnswer +
        breakdown.qaBlocks +
        breakdown.definitions +
        breakdown.structuredContent +
        breakdown.citationsTrust +
        breakdown.intentCoverage,
    ),
  );

  return { pageId: input.pageId, url: input.url, score, breakdown, issues, disclaimer: AEO_SCORE_DISCLAIMER };
}
