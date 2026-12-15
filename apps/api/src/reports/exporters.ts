import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

/**
 * Multi-format report exporters (Module 5): pure renderers from the
 * aggregated ReportData model to CSV / XLSX / PDF buffers.
 */

export interface ReportSeriesPoint {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface ReportData {
  websiteUrl: string;
  from: string;
  to: string;
  generatedAt: string;
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  series: ReportSeriesPoint[];
  topQueries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>;
  topPages: Array<{ pageUrl: string; clicks: number; impressions: number; ctr: number; position: number }>;
  ga4: { sessions: number; users: number; conversions: number; totalRevenue: number } | null;
  latestAuditScore: number | null;
  openAnomalyCount: number;
}

function csvEscape(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Renders the report as CSV (sectioned, spreadsheet-friendly). */
export function reportToCsv(data: ReportData): string {
  const lines: string[] = [];
  lines.push("SEO Performance Report");
  lines.push(`Website,${csvEscape(data.websiteUrl)}`);
  lines.push(`Period,"${data.from} to ${data.to}"`);
  lines.push(`Generated,${csvEscape(data.generatedAt)}`);
  lines.push("");
  lines.push("Summary");
  lines.push("Metric,Value");
  lines.push(`Clicks,${data.totals.clicks}`);
  lines.push(`Impressions,${data.totals.impressions}`);
  lines.push(`CTR,${data.totals.ctr}`);
  lines.push(`Average position,${data.totals.position}`);
  if (data.ga4) {
    lines.push(`GA4 organic sessions,${data.ga4.sessions}`);
    lines.push(`GA4 organic users,${data.ga4.users}`);
    lines.push(`GA4 conversions,${data.ga4.conversions}`);
    lines.push(`GA4 revenue,${data.ga4.totalRevenue}`);
  }
  lines.push(`Latest audit score,${data.latestAuditScore ?? "n/a"}`);
  lines.push(`Open anomalies,${data.openAnomalyCount}`);
  lines.push("");
  lines.push("Daily series");
  lines.push("Date,Clicks,Impressions,CTR,Position");
  for (const point of data.series) {
    lines.push([point.date, point.clicks, point.impressions, point.ctr, point.position].map(csvEscape).join(","));
  }
  lines.push("");
  lines.push("Top queries");
  lines.push("Query,Clicks,Impressions,CTR,Position");
  for (const row of data.topQueries) {
    lines.push([row.query, row.clicks, row.impressions, row.ctr, row.position].map(csvEscape).join(","));
  }
  lines.push("");
  lines.push("Top pages");
  lines.push("Page,Clicks,Impressions,CTR,Position");
  for (const row of data.topPages) {
    lines.push([row.pageUrl, row.clicks, row.impressions, row.ctr, row.position].map(csvEscape).join(","));
  }
  return lines.join("\n");
}

/** Renders the report as an XLSX workbook (Summary/Daily/Queries/Pages sheets). */
export async function reportToXlsx(data: ReportData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SEO Intelligence Platform";

  const summary = workbook.addWorksheet("Summary");
  summary.addRows([
    ["SEO Performance Report"],
    ["Website", data.websiteUrl],
    ["Period", `${data.from} to ${data.to}`],
    ["Generated", data.generatedAt],
    [],
    ["Metric", "Value"],
    ["Clicks", data.totals.clicks],
    ["Impressions", data.totals.impressions],
    ["CTR", data.totals.ctr],
    ["Average position", data.totals.position],
    ["GA4 organic sessions", data.ga4?.sessions ?? "n/a"],
    ["GA4 organic users", data.ga4?.users ?? "n/a"],
    ["GA4 conversions", data.ga4?.conversions ?? "n/a"],
    ["GA4 revenue", data.ga4?.totalRevenue ?? "n/a"],
    ["Latest audit score", data.latestAuditScore ?? "n/a"],
    ["Open anomalies", data.openAnomalyCount],
  ]);
  summary.columns = [{ width: 28 }, { width: 60 }];

  const daily = workbook.addWorksheet("Daily");
  daily.columns = [
    { header: "Date", key: "date", width: 14 },
    { header: "Clicks", key: "clicks", width: 12 },
    { header: "Impressions", key: "impressions", width: 14 },
    { header: "CTR", key: "ctr", width: 10 },
    { header: "Position", key: "position", width: 12 },
  ];
  for (const point of data.series) daily.addRow(point);

  const queries = workbook.addWorksheet("Queries");
  queries.columns = [
    { header: "Query", key: "query", width: 48 },
    { header: "Clicks", key: "clicks", width: 12 },
    { header: "Impressions", key: "impressions", width: 14 },
    { header: "CTR", key: "ctr", width: 10 },
    { header: "Position", key: "position", width: 12 },
  ];
  for (const row of data.topQueries) queries.addRow(row);

  const pages = workbook.addWorksheet("Pages");
  pages.columns = [
    { header: "Page", key: "pageUrl", width: 64 },
    { header: "Clicks", key: "clicks", width: 12 },
    { header: "Impressions", key: "impressions", width: 14 },
    { header: "CTR", key: "ctr", width: 10 },
    { header: "Position", key: "position", width: 12 },
  ];
  for (const row of data.topPages) pages.addRow(row);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as unknown as Uint8Array);
}

/** Renders the report as a text-layout PDF (summary, daily table, top queries/pages). */
export async function reportToPdf(data: ReportData): Promise<Buffer> {
  const doc = new PDFDocument({ margin: 48, size: "A4", compress: false });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  doc.fontSize(20).text("SEO Performance Report");
  doc.moveDown();
  doc.fontSize(11);
  doc.text(`Website: ${data.websiteUrl}`);
  doc.text(`Period: ${data.from} to ${data.to}`);
  doc.text(`Generated: ${data.generatedAt}`);
  doc.moveDown();
  doc.fontSize(14).text("Summary");
  doc.fontSize(11);
  doc.text(`Clicks: ${data.totals.clicks}`);
  doc.text(`Impressions: ${data.totals.impressions}`);
  doc.text(`CTR: ${data.totals.ctr}`);
  doc.text(`Average position: ${data.totals.position}`);
  if (data.ga4) {
    doc.text(`GA4 organic sessions: ${data.ga4.sessions}`);
    doc.text(`GA4 organic users: ${data.ga4.users}`);
    doc.text(`GA4 conversions: ${data.ga4.conversions}`);
    doc.text(`GA4 revenue: ${data.ga4.totalRevenue}`);
  }
  doc.text(`Latest audit score: ${data.latestAuditScore ?? "n/a"}`);
  doc.text(`Open anomalies: ${data.openAnomalyCount}`);
  doc.moveDown();
  doc.fontSize(14).text("Top queries");
  doc.fontSize(10);
  for (const row of data.topQueries.slice(0, 15)) {
    doc.text(`${row.query} — ${row.clicks} clicks, ${row.impressions} impressions, pos ${row.position}`);
  }
  doc.moveDown();
  doc.fontSize(14).text("Top pages");
  doc.fontSize(10);
  for (const row of data.topPages.slice(0, 15)) {
    doc.text(`${row.pageUrl} — ${row.clicks} clicks, ${row.impressions} impressions, pos ${row.position}`);
  }
  doc.moveDown();
  doc.fontSize(14).text("Daily series");
  doc.fontSize(10);
  for (const point of data.series) {
    doc.text(`${point.date}: ${point.clicks} clicks, ${point.impressions} impressions, CTR ${point.ctr}, pos ${point.position}`);
  }
  doc.end();
  return done;
}
