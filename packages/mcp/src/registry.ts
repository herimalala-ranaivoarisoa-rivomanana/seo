/** MCP server registry: one BaseMcpServer per domain + a combined server. */

import { BaseMcpServer, type McpAuditSink } from "./server.js";
import { crawlerTools } from "./tools/crawler.js";
import { gscTools } from "./tools/gsc.js";
import { keywordTools } from "./tools/keyword.js";
import { cmsTools } from "./tools/cms.js";
import { analyticsTools } from "./tools/analytics.js";

export interface SeoMcpServers {
  crawler: BaseMcpServer;
  gsc: BaseMcpServer;
  keyword: BaseMcpServer;
  cms: BaseMcpServer;
  analytics: BaseMcpServer;
  combined: BaseMcpServer;
}

/** Builds the five domain MCP servers plus a combined registry server. */
export function createSeoMcpServers(auditSink?: McpAuditSink): SeoMcpServers {
  const sink = auditSink;
  const crawler = new BaseMcpServer({ name: "seo-crawler-mcp", version: "0.1.0", tools: crawlerTools }, sink);
  const gsc = new BaseMcpServer({ name: "seo-gsc-mcp", version: "0.1.0", tools: gscTools }, sink);
  const keyword = new BaseMcpServer({ name: "seo-keyword-mcp", version: "0.1.0", tools: keywordTools }, sink);
  const cms = new BaseMcpServer({ name: "seo-cms-mcp", version: "0.1.0", tools: cmsTools }, sink);
  const analytics = new BaseMcpServer({ name: "seo-analytics-mcp", version: "0.1.0", tools: analyticsTools }, sink);
  const combined = new BaseMcpServer(
    {
      name: "seo-mcp",
      version: "0.1.0",
      tools: [...crawlerTools, ...gscTools, ...keywordTools, ...cmsTools, ...analyticsTools],
    },
    sink,
  );
  return { crawler, gsc, keyword, cms, analytics, combined };
}

/** Default combined registry server (all 20 tools). */
export const seoMcpRegistry: BaseMcpServer = createSeoMcpServers().combined;
