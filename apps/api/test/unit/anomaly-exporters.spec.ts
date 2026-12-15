import { describe, expect, it } from "vitest";
import { evaluateAnomalies, evaluateTechnicalErrorSpike, type DailyPoint } from "../../src/analytics/anomaly-rules.js";
import { reportToCsv, reportToPdf, reportToXlsx, type ReportData } from "../../src/reports/exporters.js";

function series(days: number, latest: Partial<DailyPoint> = {}): DailyPoint[] {
  const points: DailyPoint[] = [];
  for (let i = 0; i < days; i += 1) {
    points.push({
      date: `2026-11-${String(i + 1).padStart(2, "0")}`,
      clicks: 100,
      impressions: 2000,
      ctr: 0.05,
      position: 5,
      conversions: 8,
    });
  }
  if (days > 0) Object.assign(points[points.length - 1] as DailyPoint, latest);
  return points;
}

describe("evaluateAnomalies", () => {
  it("returns nothing with insufficient baseline data", () => {
    expect(evaluateAnomalies(series(5, { clicks: 1 }))).toEqual([]);
  });

  it("returns nothing for a normal latest day", () => {
    expect(evaluateAnomalies(series(20))).toEqual([]);
  });

  it("flags a sudden traffic drop with explainable proof", () => {
    const drafts = evaluateAnomalies(series(20, { clicks: 40 }));
    const drop = drafts.find((d) => d.type === "ANOMALY_TRAFFIC_DROP");
    expect(drop).toBeDefined();
    expect(drop?.severity).toBe("HIGH");
    expect(drop?.technicalProof.current).toBe(40);
    expect(drop?.technicalProof.baselineMean).toBe(100);
    expect(drop?.technicalProof.changePct).toBe(-60);
    expect(drop?.description).toContain("40");
  });

  it("flags impression and CTR declines", () => {
    const drafts = evaluateAnomalies(series(20, { impressions: 900, ctr: 0.03 }));
    const types = drafts.map((d) => d.type);
    expect(types).toContain("ANOMALY_IMPRESSIONS_DROP");
    expect(types).toContain("ANOMALY_CTR_DROP");
  });

  it("flags position worsening and conversion drops", () => {
    const drafts = evaluateAnomalies(series(20, { position: 9.5, conversions: 2 }));
    const types = drafts.map((d) => d.type);
    expect(types).toContain("ANOMALY_POSITION_DROP");
    expect(types).toContain("ANOMALY_CONVERSION_DROP");
  });

  it("flags technical error spikes at 3x baseline", () => {
    const spike = evaluateTechnicalErrorSpike({ todayErrors: 30, baselineDailyMean: 5, windowDays: 14 });
    expect(spike?.type).toBe("ANOMALY_TECHNICAL_ERROR_SPIKE");
    expect(evaluateTechnicalErrorSpike({ todayErrors: 6, baselineDailyMean: 5, windowDays: 14 })).toBeNull();
    expect(evaluateTechnicalErrorSpike({ todayErrors: 30, baselineDailyMean: 0, windowDays: 14 })).toBeNull();
  });
});

const SAMPLE_REPORT: ReportData = {
  websiteUrl: "https://example.com",
  from: "2026-11-01",
  to: "2026-11-28",
  generatedAt: "2026-11-29T00:00:00.000Z",
  totals: { clicks: 2800, impressions: 56000, ctr: 0.05, position: 4.8 },
  series: [{ date: "2026-11-01", clicks: 100, impressions: 2000, ctr: 0.05, position: 5 }],
  topQueries: [{ query: 'seo, "quoted" tools', clicks: 120, impressions: 2400, ctr: 0.05, position: 3.5 }],
  topPages: [{ pageUrl: "https://example.com/pricing", clicks: 300, impressions: 4000, ctr: 0.075, position: 2.9 }],
  ga4: { sessions: 900, users: 700, conversions: 40, totalRevenue: 1990 },
  latestAuditScore: 82,
  openAnomalyCount: 1,
};

describe("report exporters", () => {
  it("renders CSV with escaped cells and all sections", () => {
    const csv = reportToCsv(SAMPLE_REPORT);
    expect(csv).toContain("SEO Performance Report");
    expect(csv).toContain("Top queries");
    expect(csv).toContain('"seo, ""quoted"" tools"'); // quoted + doubled quotes
    expect(csv).toContain("2026-11-01,100,2000,0.05,5");
  });

  it("renders XLSX as a zip workbook buffer", async () => {
    const buffer = await reportToXlsx(SAMPLE_REPORT);
    expect(buffer.length).toBeGreaterThan(1000);
    expect(buffer[0]).toBe(0x50); // P
    expect(buffer[1]).toBe(0x4b); // K
  });

  it("renders PDF with %PDF signature and report text", async () => {
    const buffer = await reportToPdf(SAMPLE_REPORT);
    expect(buffer.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    // PDFKit emits text as hex-encoded TJ arrays — decode content streams.
    const raw = buffer.toString("latin1");
    const streams = [...raw.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1] ?? "");
    const decoded = streams
      .flatMap((stream) => [...stream.matchAll(/<([0-9a-fA-F]+)>/g)].map((m) => Buffer.from(m[1] ?? "", "hex").toString("latin1")))
      .join("");
    expect(decoded).toContain("SEO Performance Report");
  });
});
