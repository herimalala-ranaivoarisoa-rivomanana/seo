import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  validateSchemas,
  type SchemaValidationInput,
  type SchemaValidationResult,
} from "./schema-validator.js";

interface StoredSchemaEntry {
  __source?: string;
  [key: string]: unknown;
}

interface StoredParseFailure {
  source?: string;
  error?: string;
}

/**
 * Structured Data service (Module 2).
 * The crawler stores raw extractions (JSON-LD/Microdata/RDFa) in
 * `StructuredDataAnalysis.schemas`; this service validates them against
 * Schema.org rules per page. Visible-content mismatch checks run when the
 * stored page text is available (currently not persisted per page, so the
 * website-level response reports `contentCheckAvailable: false` honestly
 * instead of inventing comparisons).
 */
@Injectable()
export class StructuredDataService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertWebsite(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({ where: { id: websiteId }, select: { id: true } }),
    );
    if (!website) throw new NotFoundException("Website not found");
    return website;
  }

  private toValidationInputs(analysis: {
    schemas: unknown;
    invalidSchemas: unknown;
  }): SchemaValidationInput[] {
    const inputs: SchemaValidationInput[] = [];
    if (Array.isArray(analysis.schemas)) {
      for (const entry of analysis.schemas as StoredSchemaEntry[]) {
        if (entry !== null && typeof entry === "object") {
          const { __source, ...data } = entry;
          inputs.push({ source: typeof __source === "string" ? __source : "json-ld", data });
        }
      }
    }
    if (Array.isArray(analysis.invalidSchemas)) {
      for (const failure of analysis.invalidSchemas as StoredParseFailure[]) {
        inputs.push({
          source: failure.source ?? "json-ld",
          data: {},
          parseError: failure.error ?? "Invalid structured data syntax",
        });
      }
    }
    return inputs;
  }

  private summarize(results: SchemaValidationResult[]) {
    return {
      totalSchemas: results.length,
      validSchemas: results.filter((r) => r.valid).length,
      invalidSchemas: results.filter((r) => !r.valid).length,
      eligibleRichResults: results.filter((r) => r.eligibleRichResult).length,
      pagesWithIssues: 0, // filled by caller
    };
  }

  /** Per-page structured-data analysis for a website (fresh validation, no persistence). */
  async analyzeWebsite(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const analyses = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.structuredDataAnalysis.findMany({
        where: { websiteId },
        include: { page: { select: { id: true, url: true, title: true } } },
        orderBy: { analyzedAt: "desc" },
        take: 500,
      }),
    );

    const pages = analyses.map((analysis) => {
      const validations = validateSchemas(this.toValidationInputs(analysis));
      return {
        pageId: analysis.pageId,
        url: analysis.page.url,
        title: analysis.page.title,
        analyzedAt: analysis.analyzedAt,
        validations,
        parseFailures: (analysis.invalidSchemas as StoredParseFailure[] | null) ?? [],
      };
    });
    const allValidations = pages.flatMap((p) => p.validations);
    const summary = this.summarize(allValidations);
    summary.pagesWithIssues = pages.filter((p) => p.validations.some((v) => !v.valid)).length;

    return {
      websiteId,
      generatedAt: new Date().toISOString(),
      contentCheckAvailable: false,
      summary,
      pages,
    };
  }

  /**
   * Re-validates stored extractions and persists the verdicts back onto
   * each StructuredDataAnalysis row (validSchemas / invalidSchemas /
   * eligibleRichResults / warnings).
   */
  async persistAnalysis(organizationId: string, actorId: string, websiteId: string) {
    await this.assertWebsite(organizationId, actorId, websiteId);
    const analyses = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.structuredDataAnalysis.findMany({
        where: { websiteId },
        select: { id: true, pageId: true, schemas: true, invalidSchemas: true },
        take: 500,
      }),
    );

    let updated = 0;
    for (const analysis of analyses) {
      const validations = validateSchemas(this.toValidationInputs(analysis));
      const validTypes = [...new Set(validations.filter((v) => v.valid && v.type).map((v) => v.type as string))];
      const eligible = [...new Set(validations.filter((v) => v.eligibleRichResult && v.type).map((v) => v.type as string))];
      const invalid = validations
        .filter((v) => !v.valid)
        .map((v) => ({
          source: v.source,
          type: v.type,
          error:
            v.errors[0] ??
            (v.missingRequired.length > 0 ? `Missing required properties: ${v.missingRequired.join(", ")}` : "Invalid schema"),
          missingRequired: v.missingRequired,
        }));
      const warnings = validations.flatMap((v) => [
        ...v.missingRecommended.map((p) => `${v.type ?? "Unknown"}: missing recommended property "${p}"`),
        ...v.contentMismatches,
      ]);
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.structuredDataAnalysis.update({
          where: { id: analysis.id },
          data: {
            validSchemas: validTypes,
            invalidSchemas: invalid,
            eligibleRichResults: eligible,
            warnings,
            analyzedAt: new Date(),
          },
        }),
      );
      updated += 1;
    }
    return { websiteId, analyzedPages: updated, generatedAt: new Date().toISOString() };
  }
}
