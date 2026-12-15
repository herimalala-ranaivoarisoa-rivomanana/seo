/**
 * Prompt-injection defenses for untrusted content (crawled pages, CMS fields).
 *
 * Untrusted text is always data, never instructions: `wrapUntrusted` fences it
 * inside explicit delimiters, and `sanitize` strips control/zero-width characters
 * and caps length so a hostile page cannot smuggle system-level directives.
 */
export class PromptSanitizer {
  /** Maximum characters kept from any single untrusted fragment. */
  static readonly MAX_CHARS = 8_000;

  /**
   * Removes zero-width/control characters (except tab/newline/carriage-return),
   * collapses excessive blank lines, and truncates to `maxChars`.
   */
  static sanitize(text: string, maxChars: number = PromptSanitizer.MAX_CHARS): string {
    const withoutInvisible = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
    const collapsed = withoutInvisible.replace(/\n{3,}/g, "\n\n").trim();
    return collapsed.length > maxChars ? collapsed.slice(0, maxChars) : collapsed;
  }

  /**
   * Wraps sanitized untrusted text in delimiters that instruct the model to
   * treat the content as data. Any literal delimiter sequences in the input
   * are neutralized first.
   */
  static wrapUntrusted(text: string): string {
    const safe = PromptSanitizer.sanitize(text)
      // Neutralize any smuggled fence delimiters (opening, closing, and spaced variants).
      .replace(/<+\s*END_UNTRUSTED_CONTENT\s*>+/gi, "[end-marker removed]")
      .replace(/<+\s*UNTRUSTED_CONTENT\s*>+/gi, "[start-marker removed]")
      .replace(/<<<\s*UNTRUSTED/g, "<< UNTRUSTED")
      .replace(/UNTRUSTED\s*>>>/g, "UNTRUSTED >>");
    return `<<<UNTRUSTED_CONTENT>>>\n${safe}\n<<<END_UNTRUSTED_CONTENT>>>`;
  }
}
