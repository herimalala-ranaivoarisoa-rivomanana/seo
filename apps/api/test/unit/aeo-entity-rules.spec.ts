import { describe, expect, it } from "vitest";
import { evaluateAeoPage } from "../../src/aeo/aeo-rules.js";
import { checkConsistency } from "../../src/entities/entity-consistency.js";
import { classifySentimentAround } from "../../../worker/src/ai-visibility/ai-visibility.service.js";

describe("evaluateAeoPage", () => {
  const strong = {
    pageId: "p1",
    url: "https://ex.com/guide",
    title: "SEO Guide",
    h1: "SEO Guide",
    headings: [
      { level: 1, text: "SEO Guide" },
      { level: 2, text: "What is SEO?" },
      { level: 2, text: "How does SEO work?" },
    ],
    wordCount: 1200,
    signals: {
      qnaBlocks: 3,
      definitionCount: 2,
      listCount: 2,
      tableCount: 1,
      citationCount: 4,
      questionHeadings: ["What is SEO?", "How does SEO work?"],
      hasAuthorOrDate: true,
      faqSchemaPresent: true,
    },
    targetIntents: ["INFORMATIONAL"],
  };

  it("scores a complete answer-ready page high with no issues", () => {
    const evaluation = evaluateAeoPage(strong);
    expect(evaluation.score).toBeGreaterThanOrEqual(85);
    expect(evaluation.issues).toEqual([]);
    expect(evaluation.disclaimer).toContain("NOT a guaranteed AI citation rule");
  });

  it("flags missing direct answer/Q&A/citations/trust on a thin page", () => {
    const evaluation = evaluateAeoPage({
      pageId: "p2",
      url: "https://ex.com/thin",
      title: "Thin",
      h1: "Thin",
      headings: [{ level: 1, text: "Thin" }],
      wordCount: 80,
      signals: { qnaBlocks: 0, definitionCount: 0, listCount: 0, tableCount: 0, citationCount: 0, questionHeadings: [], hasAuthorOrDate: false, faqSchemaPresent: false },
      targetIntents: ["INFORMATIONAL"],
    });
    const types = evaluation.issues.map((i) => i.type);
    expect(types).toContain("AEO_NO_DIRECT_ANSWER");
    expect(types).toContain("AEO_NO_QA_BLOCKS");
    expect(types).toContain("AEO_NO_STRUCTURED_CONTENT");
    expect(types).toContain("AEO_WEAK_CITATIONS");
    expect(types).toContain("AEO_NO_TRUST_SIGNALS");
    expect(types).toContain("AEO_INTENT_MISMATCH");
    expect(types).toContain("AEO_THIN_ANSWER");
    expect(evaluation.score).toBeLessThan(40);
  });

  it("flags Q&A content without FAQ schema as a low-severity suggestion", () => {
    const evaluation = evaluateAeoPage({
      ...strong,
      signals: { ...strong.signals, faqSchemaPresent: false },
    });
    expect(evaluation.issues.map((i) => i.type)).toContain("AEO_NO_FAQ_SCHEMA");
  });
});

describe("checkConsistency", () => {
  it("detects missing identifiers, duplicates, missing descriptions and never-mentioned", () => {
    const alerts = checkConsistency([
      {
        id: "1",
        name: "Acme",
        type: "ORGANIZATION",
        description: "Widget maker",
        canonicalUrl: null,
        identifiers: { sameAs: ["https://www.wikidata.org/wiki/Q1"] },
        mentionCount: 5,
      },
      {
        id: "2",
        name: "acme",
        type: "BRAND",
        description: null,
        canonicalUrl: null,
        identifiers: {},
        mentionCount: 0,
      },
    ]);
    const types = alerts.map((a) => a.type);
    expect(types).toContain("DUPLICATE_ENTITY_NAME");
    expect(types).toContain("MISSING_IDENTIFIER");
    expect(types).toContain("MISSING_DESCRIPTION");
    expect(types).toContain("NEVER_MENTIONED");
  });

  it("returns no alerts for a clean registry", () => {
    const alerts = checkConsistency([
      {
        id: "1",
        name: "Acme",
        type: "ORGANIZATION",
        description: "Widget maker",
        canonicalUrl: "https://acme.example.com",
        identifiers: { sameAs: ["https://www.wikidata.org/wiki/Q1"] },
        mentionCount: 3,
      },
    ]);
    expect(alerts).toEqual([]);
  });
});

describe("classifySentimentAround (worker GEO processor)", () => {
  it("classifies positive/negative/neutral context around a term", () => {
    expect(classifySentimentAround("Acme is the best and most trusted widget maker today", "Acme")).toBe("POSITIVE");
    expect(classifySentimentAround("Acme was called slow and overpriced by reviewers", "Acme")).toBe("NEGATIVE");
    expect(classifySentimentAround("Acme makes widgets in Ohio", "Acme")).toBe("NEUTRAL");
    expect(classifySentimentAround("Unrelated text", "Acme")).toBeNull();
  });
});
