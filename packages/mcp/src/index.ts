/** @seo/mcp — internal SEO MCP servers (Zod schemas, RBAC, audit logging, read/write isolation). */

export type {
  McpContext,
  McpServerConfig,
  ToolDefinition,
  ToolScope,
  McpToolResult,
  JsonSchema,
  McpJsonRpcRequest,
  McpJsonRpcResponse,
} from "./types.js";
export { zodToJsonSchema, MCP_ERROR } from "./types.js";
export type { McpExecutionContext, McpAuditEntry, McpAuditSink } from "./server.js";
export {
  BaseMcpServer,
  NoopAuditSink,
  InMemoryAuditSink,
  McpToolNotFoundError,
  McpPermissionError,
  McpValidationError,
} from "./server.js";
export { crawlerTools } from "./tools/crawler.js";
export { gscTools } from "./tools/gsc.js";
export { keywordTools, classifyIntentHeuristic } from "./tools/keyword.js";
export { cmsTools } from "./tools/cms.js";
export { analyticsTools } from "./tools/analytics.js";
export { createSeoMcpServers, seoMcpRegistry } from "./registry.js";
export type { SeoMcpServers } from "./registry.js";
export { AGENT_CATALOG, UNTRUSTED_DATA_RULE, getAgentCatalogEntry } from "./agent-catalog.js";
export type { AgentCatalogEntry, AgentTypeValue, GroundingStep } from "./agent-catalog.js";
