/**
 * Deterministic search-intent classifier (Module 1).
 *
 * Rule-based and explainable by design — no ML black box for Phase 2:
 * strong transactional signals win first, then commercial evaluation
 * signals, then navigational access signals, then informational question/
 * learning signals. Anything unmatched defaults to INFORMATIONAL with low
 * confidence so users can override the intent manually at any time.
 */

export type SearchIntentName = "INFORMATIONAL" | "NAVIGATIONAL" | "COMMERCIAL" | "TRANSACTIONAL";

export interface IntentClassification {
  intent: SearchIntentName;
  /** 0..1 confidence in the assigned intent. */
  confidence: number;
  /** Human-readable justification shown in the UI. */
  rationale: string;
  /** Matched signal words that drove the decision. */
  signals: string[];
}

const TRANSACTIONAL = /\b(buy|price|pricing|cost|coupon|discount|deal|deals|order|hire|book\s+now|subscribe|purchase|cheap|sale|free\s+trial|get\s+started)\b/g;
const COMMERCIAL = /\b(best|top\s+\d+|review|reviews|vs\.?|versus|compare|comparison|alternatives?|pros\s+and\s+cons|worth\s+it)\b/g;
const NAVIGATIONAL = /\b(log\s?in|log-in|sign\s?in|sign-in|download|official|homepage|site:|app)\b/g;
const INFORMATIONAL = /\b(how|what|why|when|where|who|guide|tutorial|examples?|meaning|definition|tips?|ideas?|strateg\w+|checklist|template|benefits?|importance)\b/g;

function matchedSignals(text: string, pattern: RegExp): string[] {
  const signals: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const signal = match[0].toLowerCase();
    if (!signals.includes(signal)) signals.push(signal);
  }
  return signals;
}

/**
 * Classifies a keyword's search intent from its wording alone.
 * Priority: TRANSACTIONAL > COMMERCIAL > NAVIGATIONAL > INFORMATIONAL.
 */
export function classifyIntent(term: string): IntentClassification {
  const text = term.toLowerCase();

  const transactional = matchedSignals(text, TRANSACTIONAL);
  if (transactional.length > 0) {
    return {
      intent: "TRANSACTIONAL",
      confidence: 0.9,
      rationale: `Contains ready-to-buy signals (${transactional.join(", ")}): the searcher is likely to purchase, subscribe or book now.`,
      signals: transactional,
    };
  }

  const commercial = matchedSignals(text, COMMERCIAL);
  if (commercial.length > 0) {
    return {
      intent: "COMMERCIAL",
      confidence: 0.85,
      rationale: `Contains evaluation signals (${commercial.join(", ")}): the searcher is comparing options before choosing one.`,
      signals: commercial,
    };
  }

  const navigational = matchedSignals(text, NAVIGATIONAL);
  if (navigational.length > 0) {
    return {
      intent: "NAVIGATIONAL",
      confidence: 0.8,
      rationale: `Contains access signals (${navigational.join(", ")}): the searcher wants to reach a specific site, app or login page.`,
      signals: navigational,
    };
  }

  const informational = matchedSignals(text, INFORMATIONAL);
  if (informational.length > 0) {
    return {
      intent: "INFORMATIONAL",
      confidence: 0.75,
      rationale: `Contains learning signals (${informational.join(", ")}): the searcher wants to understand a topic.`,
      signals: informational,
    };
  }

  return {
    intent: "INFORMATIONAL",
    confidence: 0.55,
    rationale:
      "No transactional, commercial or navigational signals detected — defaulted to informational. Review and adjust manually if the wording implies another intent.",
    signals: [],
  };
}
