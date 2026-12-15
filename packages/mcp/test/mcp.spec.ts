import { describe, expect, it } from "vitest";
import {
  BaseMcpServer,
  InMemoryAuditSink,
  McpPermissionError,
  McpToolNotFoundError,
  McpValidationError,
  classifyIntentHeuristic,
  createSeoMcpServers,
  zodToJsonSchema,
} from "../src/index.js";
import { z } from "zod";

const VALID_CUID = "cjld2cjxh0000qzrmn831i7rn";
const ctx = (permissions: string[]) => ({
  organizationId: "org-test-1",
  actorId: "user-test-1",
  permissions,
  idempotencyKey: "test-1",
});

describe("MCP registry", () => {
  it("registers all 20 SEO tools across the five domains", () => {
    const servers = createSeoMcpServers();
    expect(servers.crawler.toolNames()).toHaveLength(5);
    expect(servers.gsc.toolNames()).toHaveLength(4);
    expect(servers.keyword.toolNames()).toHaveLength(4);
    expect(servers.cms.toolNames()).toHaveLength(4);
    expect(servers.analytics.toolNames()).toHaveLength(3);
    expect(servers.combined.toolNames()).toHaveLength(20);
  });

  it("exposes read/write scopes: only crawl_website, group_keywords and 2 CMS proposals are writes", () => {
    const servers = createSeoMcpServers();
    const writes = servers.combined
      .toolDefinitions()
      .filter((t) => t.scope === "write")
      .map((t) => t.name)
      .sort();
    expect(writes).toEqual(["crawl_website", "group_keywords", "update_metadata", "update_product_description"]);
  });
});

describe("MCP JSON-RPC", () => {
  it("answers initialize and tools/list with Zod-derived JSON Schemas", async () => {
    const servers = createSeoMcpServers();
    const init = await servers.crawler.handleRequest(
      { jsonrpc: "2.0", id: 1, method: "initialize" },
      ctx(["crawl:read"]),
    );
    expect(init.result).toMatchObject({ serverInfo: { name: "seo-crawler-mcp" } });

    const list = await servers.crawler.handleRequest(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ctx(["crawl:read"]),
    );
    const result = list.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> };
    const crawlTool = result.tools.find((t) => t.name === "crawl_website");
    expect(crawlTool?.inputSchema.properties).toHaveProperty("websiteId");
    expect(crawlTool?.inputSchema.properties).toHaveProperty("maxDepth");
  });

  it("rejects unknown methods with METHOD_NOT_FOUND", async () => {
    const servers = createSeoMcpServers();
    const res = await servers.combined.handleRequest(
      { jsonrpc: "2.0", id: 3, method: "nope/nope" },
      ctx([]),
    );
    expect(res.error?.code).toBe(-32601);
  });
});

describe("MCP RBAC + validation (fail closed, before any DB access)", () => {
  it("throws McpPermissionError when required permission is missing", async () => {
    const servers = createSeoMcpServers();
    await expect(
      servers.crawler.callTool("get_page_data", { pageId: VALID_CUID }, ctx(["keyword:read"])),
    ).rejects.toBeInstanceOf(McpPermissionError);
  });

  it("throws McpValidationError on invalid input (non-cuid id)", async () => {
    const servers = createSeoMcpServers();
    await expect(
      servers.crawler.callTool("get_page_data", { pageId: "not-a-cuid" }, ctx(["crawl:read"])),
    ).rejects.toBeInstanceOf(McpValidationError);
  });

  it("throws McpToolNotFoundError for unregistered tools", async () => {
    const servers = createSeoMcpServers();
    await expect(servers.combined.callTool("delete_everything", {}, ctx(["crawl:read"]))).rejects.toBeInstanceOf(
      McpToolNotFoundError,
    );
  });

  it("classify_intent is read-only and heuristic-transparent (no DB needed)", async () => {
    const servers = createSeoMcpServers();
    const res = await servers.keyword.callTool(
      "classify_intent",
      { term: "buy wireless headphones price" },
      ctx(["keyword:read"]),
    );
    expect(res.ok).toBe(true);
    expect(res.data).toMatchObject({ intent: "TRANSACTIONAL" });
  });

  it("audits write-scope attempts only (CMS proposal path is HITL-blocked at the handler)", async () => {
    const sink = new InMemoryAuditSink();
    const server = new BaseMcpServer(
      {
        name: "test",
        version: "0.1.0",
        tools: createSeoMcpServers(sink).cms.toolDefinitions(),
      },
      sink,
    );
    // Missing BOTH fields -> handler-level rejection, but the call is still audited.
    const res = await server.callTool(
      "update_metadata",
      { integrationId: VALID_CUID, catalogItemId: VALID_CUID },
      ctx(["integration:sync"]),
    );
    expect(res.ok).toBe(false);
    expect(sink.entries).toHaveLength(1);
    expect(sink.entries[0]?.tool).toBe("update_metadata");
    expect(sink.entries[0]?.scope).toBe("write");
  });
});

describe("zodToJsonSchema + intent heuristic", () => {
  it("marks required fields and unwraps optionals", () => {
    const schema = zodToJsonSchema(z.object({ a: z.string(), b: z.number().optional(), c: z.enum(["X", "Y"]) }));
    expect(schema.required).toEqual(expect.arrayContaining(["a", "c"]));
    expect(schema.required).not.toContain("b");
    expect(schema.properties?.c?.enum).toEqual(["X", "Y"]);
  });

  it("classifies intents deterministically", () => {
    expect(classifyIntentHeuristic("how to boil eggs").intent).toBe("INFORMATIONAL");
    expect(classifyIntentHeuristic("acme login").intent).toBe("NAVIGATIONAL");
    expect(classifyIntentHeuristic("best crm software vs competitors").intent).toBe("COMMERCIAL");
    expect(classifyIntentHeuristic("buy iphone 15 price").intent).toBe("TRANSACTIONAL");
  });
});
