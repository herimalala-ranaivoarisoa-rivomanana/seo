import * as cheerio from "cheerio";

/**
 * HTML extraction for crawled pages (cheerio): SEO meta signals, heading
 * structure, internal/external links, image alt coverage, and structured
 * data extraction (JSON-LD, Microdata, RDFa — lightweight attribute scan).
 */

export interface ParsedLink {
  /** Absolute URL. */
  href: string;
  anchorText: string;
}

export interface ParsedPage {
  title: string | null;
  metaDescription: string | null;
  metaRobots: string | null;
  h1: string | null;
  headings: Array<{ level: number; text: string }>;
  canonicalUrl: string | null;
  wordCount: number;
  internalLinks: ParsedLink[];
  externalLinks: ParsedLink[];
  imagesTotal: number;
  imagesMissingAlt: number;
  /** AEO readiness signals extracted for the API analyzer (Phase 5). */
  contentSignals: ContentSignals;
}

export interface ContentSignals {
  /** Headings phrased as questions (Q&A block approximation). */
  qnaBlocks: number;
  /** Paragraphs containing a definitional copula ("is/are/refers to/means/defined as"). */
  definitionCount: number;
  /** Lists (ul/ol) with at least 3 items. */
  listCount: number;
  tableCount: number;
  /** External links (candidate citations). */
  citationCount: number;
  questionHeadings: string[];
  hasAuthorOrDate: boolean;
  faqSchemaPresent: boolean;
}

/** One extracted structured-data object; `__source` records the syntax it came from. */
export type ExtractedSchema = Record<string, unknown> & { __source: "json-ld" | "microdata" | "rdfa" };

export interface InvalidStructuredData {
  source: "json-ld" | "microdata" | "rdfa";
  error: string;
  snippet?: string;
}

export interface StructuredExtraction {
  schemas: ExtractedSchema[];
  invalidSchemas: InvalidStructuredData[];
}

export interface ParsedHtml {
  page: ParsedPage;
  structured: StructuredExtraction;
}

function absoluteUrl(raw: string, base: string): string | null {
  try {
    return new URL(raw, base).toString();
  } catch {
    return null;
  }
}

function typeFromAttr(value: string | undefined): string | null {
  if (!value) return null;
  const segments = value.trim().split(/[\s/]+/).filter(Boolean);
  const last = segments[segments.length - 1];
  return last ? last : null;
}

/**
 * Parses one HTML document. `pageUrl` is the final (post-redirect) URL used
 * to resolve relative links/canonicals and to classify internal links.
 */
export function parseHtml(html: string, pageUrl: string): ParsedHtml {
  const $ = cheerio.load(html);
  const origin = (() => {
    try {
      return new URL(pageUrl).origin;
    } catch {
      return pageUrl;
    }
  })();

  const title = $("title").first().text().trim() || null;
  const metaDescription = $('meta[name="description"]').first().attr("content")?.trim() || null;
  const metaRobots = $('meta[name="robots"]').first().attr("content")?.trim() || null;

  const headings: ParsedPage["headings"] = [];
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    const tag = (el as { tagName?: string }).tagName?.toLowerCase() ?? "";
    const level = Number.parseInt(tag.slice(1), 10);
    const text = $(el).text().replace(/\s+/g, " ").trim();
    if (Number.isFinite(level) && text.length > 0) headings.push({ level, text });
  });
  const h1 = headings.find((h) => h.level === 1)?.text ?? null;

  const canonicalRaw = $('link[rel="canonical"]').first().attr("href");
  const canonicalUrl = canonicalRaw ? absoluteUrl(canonicalRaw, pageUrl) : null;

  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const wordCount = bodyText.length > 0 ? bodyText.split(" ").filter(Boolean).length : 0;

  const internalLinks: ParsedLink[] = [];
  const externalLinks: ParsedLink[] = [];
  $("a[href]").each((_, el) => {
    const rawHref = $(el).attr("href")?.trim();
    if (!rawHref || rawHref.startsWith("#")) return;
    if (/^(mailto|tel|javascript|data):/i.test(rawHref)) return;
    const href = absoluteUrl(rawHref, pageUrl);
    if (!href) return;
    let linkOrigin = "";
    try {
      linkOrigin = new URL(href).origin;
    } catch {
      return;
    }
    const entry: ParsedLink = { href, anchorText: $(el).text().replace(/\s+/g, " ").trim().slice(0, 200) };
    if (linkOrigin === origin) internalLinks.push(entry);
    else externalLinks.push(entry);
  });

  let imagesTotal = 0;
  let imagesMissingAlt = 0;
  $("img").each((_, el) => {
    imagesTotal += 1;
    const alt = $(el).attr("alt");
    if (alt === undefined || alt.trim().length === 0) imagesMissingAlt += 1;
  });

  const structured = extractStructuredData($);

  // AEO content signals (answer-readiness heuristics inputs — see AeoModule).
  const questionHeadings = headings
    .map((h) => h.text)
    .filter((text) => /\?\s*$/.test(text) || /^(how|what|why|when|where|who|which|can|do|does|is|are)\b/i.test(text));
  let definitionCount = 0;
  $("p").each((_, el) => {
    if (/\b(is|are|refers to|means|defined as)\b/i.test($(el).text())) definitionCount += 1;
  });
  let listCount = 0;
  $("ul, ol").each((_, el) => {
    if ($(el).children("li").length >= 3) listCount += 1;
  });
  const hasAuthorOrDate =
    $('meta[name="author"]').length > 0 ||
    $('meta[property="article:published_time"]').length > 0 ||
    $("[itemprop=\"datePublished\"], [itemprop=\"author\"], [rel=\"author\"]").length > 0;
  const contentSignals: ContentSignals = {
    qnaBlocks: questionHeadings.length,
    definitionCount,
    listCount,
    tableCount: $("table").length,
    citationCount: externalLinks.length,
    questionHeadings,
    hasAuthorOrDate,
    faqSchemaPresent: structured.schemas.some((s) => s["@type"] === "FAQPage"),
  };

  return {
    page: {
      title,
      metaDescription,
      metaRobots,
      h1,
      headings,
      canonicalUrl,
      wordCount,
      internalLinks,
      externalLinks,
      imagesTotal,
      imagesMissingAlt,
      contentSignals,
    },
    structured,
  };
}

/** Extracts JSON-LD (full + @graph), Microdata and RDFa-lite from the DOM. */
export function extractStructuredData($: cheerio.CheerioAPI): StructuredExtraction {
  const schemas: ExtractedSchema[] = [];
  const invalidSchemas: InvalidStructuredData[] = [];

  // JSON-LD scripts.
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html()?.trim() ?? "";
    if (raw.length === 0) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      const pushObject = (value: unknown) => {
        if (value !== null && typeof value === "object" && !Array.isArray(value)) {
          schemas.push({ ...(value as Record<string, unknown>), __source: "json-ld" });
        }
      };
      if (Array.isArray(parsed)) {
        for (const item of parsed) pushObject(item);
      } else if (parsed !== null && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (Array.isArray(record["@graph"])) {
          for (const item of record["@graph"]) pushObject(item);
        } else {
          pushObject(record);
        }
      } else {
        invalidSchemas.push({ source: "json-ld", error: "JSON-LD top-level value is not an object or array", snippet: raw.slice(0, 200) });
      }
    } catch (error) {
      invalidSchemas.push({
        source: "json-ld",
        error: error instanceof Error ? error.message : "JSON parse failed",
        snippet: raw.slice(0, 200),
      });
    }
  });

  // Microdata: itemscope/itemtype blocks with itemprop descendants.
  $("[itemscope]").each((_, el) => {
    const type = typeFromAttr($(el).attr("itemtype"));
    if (!type) return;
    const record: Record<string, unknown> = { "@type": type, __source: "microdata" };
    $(el)
      .find("[itemprop]")
      .each((__, propEl) => {
        const prop = $(propEl).attr("itemprop")?.trim();
        if (!prop || record[prop] !== undefined) return;
        const content =
          $(propEl).attr("content") ?? $(propEl).attr("href") ?? $(propEl).text().replace(/\s+/g, " ").trim();
        if (content.length > 0) record[prop] = content;
      });
    schemas.push(record as ExtractedSchema);
  });

  // RDFa-lite: typeof blocks with property descendants.
  $("[typeof]").each((_, el) => {
    const type = typeFromAttr($(el).attr("typeof"));
    if (!type) return;
    const record: Record<string, unknown> = { "@type": type, __source: "rdfa" };
    $(el)
      .find("[property]")
      .each((__, propEl) => {
        const prop = $(propEl).attr("property")?.trim();
        if (!prop || record[prop] !== undefined) return;
        const content =
          $(propEl).attr("content") ?? $(propEl).attr("href") ?? $(propEl).text().replace(/\s+/g, " ").trim();
        if (content.length > 0) record[prop] = content;
      });
    schemas.push(record as ExtractedSchema);
  });

  return { schemas, invalidSchemas };
}
