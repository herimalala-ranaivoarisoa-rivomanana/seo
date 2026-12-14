import { Inject, Injectable, Logger } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/configuration.js";

/**
 * Core Web Vitals via the Google PageSpeed Insights API (Module 2).
 * Lab data = Lighthouse simulated run; Field data = CrUX real-user p75
 * (28-day) when available. The two are always distinguished in results —
 * never blended. Without `PAGESPEED_API_KEY` the service degrades
 * explicitly (`status: "unconfigured"`) instead of fabricating metrics.
 */

export interface CwvLabData {
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  performanceScore: number | null;
}

export interface CwvFieldData {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  overallCategory: string | null;
}

export interface PerformanceReport {
  status: "ok" | "degraded" | "unconfigured";
  message: string;
  pageUrl: string;
  strategy: "mobile";
  checkedAt: string;
  /** Lighthouse lab measurements (simulated). */
  lab: CwvLabData | null;
  /** CrUX field measurements (real users, p75) — null when unavailable. */
  field: CwvFieldData | null;
  source: "lab+field" | "lab-only" | "unavailable";
}

interface PsiMetric {
  percentile?: number;
  category?: string;
}

@Injectable()
export class PageSpeedService {
  private readonly logger = new Logger(PageSpeedService.name);

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Fetches mobile CWV for a URL; never throws — degrades with a reason. */
  async getPerformance(pageUrl: string): Promise<PerformanceReport> {
    const checkedAt = new Date().toISOString();
    const apiKey = this.config.PAGESPEED_API_KEY;
    if (!apiKey) {
      return {
        status: "unconfigured",
        message:
          "PageSpeed Insights API key is not configured (PAGESPEED_API_KEY) — Core Web Vitals are unavailable. Lab and field data are both unmeasured.",
        pageUrl,
        strategy: "mobile",
        checkedAt,
        lab: null,
        field: null,
        source: "unavailable",
      };
    }

    const endpoint = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
    endpoint.searchParams.set("url", pageUrl);
    endpoint.searchParams.set("strategy", "mobile");
    endpoint.searchParams.append("category", "performance");
    endpoint.searchParams.set("key", apiKey);

    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(45_000) });
      if (!response.ok) {
        return this.degraded(pageUrl, checkedAt, `PageSpeed Insights API returned HTTP ${response.status}`);
      }
      const payload = (await response.json()) as {
        lighthouseResult?: {
          categories?: { performance?: { score?: number } };
          audits?: Record<string, { numericValue?: number } | undefined>;
        };
        loadingExperience?: { overall_category?: string; metrics?: Record<string, PsiMetric> };
      };
      const audits = payload.lighthouseResult?.audits ?? {};
      const metrics = payload.loadingExperience?.metrics ?? {};
      const lab: CwvLabData = {
        lcpMs: audits["largest-contentful-paint"]?.numericValue ?? null,
        cls: audits["cumulative-layout-shift"]?.numericValue ?? null,
        tbtMs: audits["total-blocking-time"]?.numericValue ?? null,
        performanceScore:
          typeof payload.lighthouseResult?.categories?.performance?.score === "number"
            ? Math.round(payload.lighthouseResult.categories.performance.score * 100)
            : null,
      };
      const hasField =
        metrics["LARGEST_CONTENTFUL_PAINT_MS"] !== undefined || metrics["INTERACTION_TO_NEXT_PAINT_MS"] !== undefined;
      const field: CwvFieldData | null = hasField
        ? {
            lcpMs: metrics["LARGEST_CONTENTFUL_PAINT_MS"]?.percentile ?? null,
            inpMs: metrics["INTERACTION_TO_NEXT_PAINT_MS"]?.percentile ?? null,
            cls:
              typeof metrics["CUMULATIVE_LAYOUT_SHIFT_SCORE"]?.percentile === "number"
                ? metrics["CUMULATIVE_LAYOUT_SHIFT_SCORE"].percentile / 100
                : null,
            overallCategory: payload.loadingExperience?.overall_category ?? null,
          }
        : null;
      return {
        status: "ok",
        message: field
          ? "Lab (Lighthouse simulation) and field (CrUX p75, real users) Core Web Vitals measured."
          : "Lab (Lighthouse simulation) measured; no CrUX field data available for this URL yet (needs real traffic).",
        pageUrl,
        strategy: "mobile",
        checkedAt,
        lab,
        field,
        source: field ? "lab+field" : "lab-only",
      };
    } catch (error) {
      this.logger.warn(`PageSpeed fetch failed for ${pageUrl}: ${error instanceof Error ? error.message : String(error)}`);
      return this.degraded(
        pageUrl,
        checkedAt,
        `PageSpeed Insights request failed (${error instanceof Error ? error.name : "error"}) — performance data unavailable.`,
      );
    }
  }

  private degraded(pageUrl: string, checkedAt: string, message: string): PerformanceReport {
    return {
      status: "degraded",
      message,
      pageUrl,
      strategy: "mobile",
      checkedAt,
      lab: null,
      field: null,
      source: "unavailable",
    };
  }
}
