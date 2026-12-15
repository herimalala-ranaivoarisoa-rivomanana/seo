/** Base MCP server: JSON-RPC dispatch, Zod validation, RBAC, audit logging.
 * Framework-agnostic (no NestJS import) so it runs in the API and the worker. */

import type {
  McpContext,
  McpJsonRpcRequest,
  McpJsonRpcResponse,
  McpServerConfig,
  ToolDefinition,
} from "./types.js";
import { MCP_ERROR, zodToJsonSchema } from "./types.js";

/** Context carried by MCP tool executions. */
export interface McpExecutionContext {
  organizationId: string;
  actorId: string;
  permissions: string[];
  idempotencyKey: string;
}

/** Audit entry recorded for write-tool invocations. */
export interface McpAuditEntry {
  organizationId: string;
  actorId: string;
  tool: string;
  scope: "read" | "write";
  input: Record<string, unknown>;
  ok: boolean;
  error?: string;
  createdAt: Date;
}

/** Audit log sink — implement to persist audit entries (e.g. to AuditLog table). */
export interface McpAuditSink {
  write(entry: McpAuditEntry): Promise<void>;
}

/** No-op audit sink for tests / environments without a persistence layer. */
export class NoopAuditSink implements McpAuditSink {
  async write(): Promise<void> {
    // intentionally empty
  }
}

/** In-memory audit sink (useful in tests). */
export class InMemoryAuditSink implements McpAuditSink {
  entries: McpAuditEntry[] = [];
  async write(entry: McpAuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

/** Thrown when a tool name is not registered on the server. */
export class McpToolNotFoundError extends Error {
  readonly status = 404;
  constructor(tool: string) {
    super(`Unknown MCP tool: ${tool}`);
    this.name = "McpToolNotFoundError";
  }
}

/** Thrown when the caller lacks a permission required by a tool. */
export class McpPermissionError extends Error {
  readonly status = 403;
  constructor(tool: string, missing: string[]) {
    super(`MCP tool '${tool}' requires permission(s): ${missing.join(", ")}`);
    this.name = "McpPermissionError";
  }
}

/** Thrown when tool input fails Zod validation. */
export class McpValidationError extends Error {
  readonly status = 400;
  constructor(tool: string, details: string) {
    super(`Invalid input for tool '${tool}': ${details}`);
    this.name = "McpValidationError";
  }
}

/** Base MCP server.
 *
 * - `callTool(name, input, context)` — programmatic entry used by agents and
 *   NestJS controllers: RBAC (fail closed), Zod input validation, handler
 *   execution, Zod output validation, audit logging for write tools.
 * - `handleRequest(request, context)` — JSON-RPC 2.0 dispatch
 *   (initialize / tools/list / tools/call) over the same guarantees.
 *
 * Read tools never mutate external state. Write tools are audited and, in the
 * CMS server, only *propose* changes behind a human approval gate.
 */
export class BaseMcpServer {
  private readonly tools = new Map<string, ToolDefinition>();
  private readonly auditSink: McpAuditSink;
  readonly name: string;
  readonly version: string;

  constructor(config: McpServerConfig, auditSink: McpAuditSink = new NoopAuditSink()) {
    this.name = config.name;
    this.version = config.version;
    this.auditSink = auditSink;
    for (const tool of config.tools) {
      this.registerTool(tool);
    }
  }

  /** Register a tool (later registration wins). The JSON Schema advertised to
   * MCP clients is always derived from the Zod input schema. */
  registerTool(tool: ToolDefinition): void {
    this.tools.set(tool.name, { ...tool, inputJsonSchema: zodToJsonSchema(tool.inputSchema) });
  }

  /** All registered tool names, sorted. */
  toolNames(): string[] {
    return [...this.tools.keys()].sort();
  }

  /** All registered tool definitions. */
  toolDefinitions(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  /** Get a tool definition by name. */
  getTool(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /** Programmatic tool call. Throws McpToolNotFoundError / McpPermissionError /
   * McpValidationError; handler failures return `{ ok: false, error }`. */
  async callTool(
    name: string,
    input: unknown,
    context: McpExecutionContext,
  ): Promise<{ ok: boolean; data?: unknown; error?: string; auditLogId?: string }> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new McpToolNotFoundError(name);
    }

    const missing = tool.requiredPermissions.filter((p) => !context.permissions.includes(p));
    if (missing.length > 0) {
      throw new McpPermissionError(name, missing);
    }

    let parsedInput: Record<string, unknown>;
    try {
      parsedInput = tool.inputSchema.parse(input) as Record<string, unknown>;
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      throw new McpValidationError(name, details);
    }

    const start = Date.now();
    let result: { ok: boolean; data?: unknown; error?: string; auditLogId?: string };
    try {
      const ctx: McpContext = {
        organizationId: context.organizationId,
        actorId: context.actorId,
        permissions: context.permissions,
        idempotencyKey: context.idempotencyKey,
      };
      result = await tool.handler(parsedInput, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ level: 50, tool: name, organizationId: context.organizationId, err: message, msg: `mcp tool '${name}' failed` }));
      result = { ok: false, error: message };
    }

    // Output validation (fail closed: never return malformed data).
    if (result.ok && result.data !== undefined) {
      try {
        tool.outputSchema.parse(result.data);
      } catch (error) {
        const details = error instanceof Error ? error.message : String(error);
        console.error(JSON.stringify({ level: 50, tool: name, organizationId: context.organizationId, err: details, msg: `mcp tool '${name}' output failed schema validation` }));
        result = { ok: false, error: `Tool '${name}' produced invalid output: ${details}` };
      }
    }

    if (tool.scope === "write") {
      await this.auditSink.write({
        organizationId: context.organizationId,
        actorId: context.actorId,
        tool: name,
        scope: tool.scope,
        input: parsedInput,
        ok: result.ok,
        ...(result.error ? { error: result.error } : {}),
        createdAt: new Date(),
      });
      result.auditLogId = `audit-${Date.now()}`;
    }

    console.log(JSON.stringify({ level: 30, tool: name, scope: tool.scope, ok: result.ok, durationMs: Date.now() - start, msg: `mcp tool '${name}' ${result.ok ? "completed" : "failed"}` }));
    return result;
  }

  /** Handle a JSON-RPC 2.0 request. Returns a response object (never throws). */
  async handleRequest(request: McpJsonRpcRequest, context: McpExecutionContext): Promise<McpJsonRpcResponse> {
    const { method, params = {}, id } = request;
    try {
      switch (method) {
        case "initialize": {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: this.name, version: this.version },
            },
          };
        }
        case "tools/list": {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              tools: [...this.tools.values()].map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputJsonSchema,
              })),
            },
          };
        }
        case "tools/call": {
          const name = params.name;
          const args = params.arguments ?? {};
          if (typeof name !== "string") {
            return this.errorResponse(id, MCP_ERROR.INVALID_PARAMS, "tools/call requires a string `name`");
          }
          try {
            const result = await this.callTool(name, args, context);
            return {
              jsonrpc: "2.0",
              id,
              result: {
                content: [{ type: "text", text: JSON.stringify(result.data ?? {}) }],
                structuredContent: result.data ?? {},
                isError: !result.ok,
                ...(result.error ? { error: result.error } : {}),
              },
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const code =
              error instanceof McpToolNotFoundError ? MCP_ERROR.INVALID_PARAMS
              : error instanceof McpPermissionError ? MCP_ERROR.INVALID_REQUEST
              : error instanceof McpValidationError ? MCP_ERROR.INVALID_PARAMS
              : MCP_ERROR.INTERNAL_ERROR;
            return this.errorResponse(id, code, message);
          }
        }
        default: {
          return this.errorResponse(id, MCP_ERROR.METHOD_NOT_FOUND, `Unknown method: ${method}`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ level: 50, method, organizationId: context.organizationId, err: message, msg: "mcp request failed" }));
      return this.errorResponse(id, MCP_ERROR.INTERNAL_ERROR, message);
    }
  }

  private errorResponse(id: McpJsonRpcResponse["id"], code: number, message: string): McpJsonRpcResponse {
    return { jsonrpc: "2.0", id, error: { code, message } };
  }
}
