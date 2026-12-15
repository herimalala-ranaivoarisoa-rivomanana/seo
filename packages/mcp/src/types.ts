/** MCP protocol types and shared contract for internal SEO MCP servers. */

import type { ZodTypeAny } from "zod";

/** Execution context carried into every MCP tool call. */
export interface McpContext {
  organizationId: string;
  actorId: string;
  permissions: string[];
  /** Idempotency key for write operations (caller-supplied or generated). */
  idempotencyKey: string;
}

/** Scope of a tool: read-only vs mutating external state. */
export type ToolScope = "read" | "write";

/** Result of a tool call. */
export interface McpToolResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  auditLogId?: string;
}

/** JSON Schema representation of a Zod schema (subset emitted to MCP clients). */
export interface JsonSchema {
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  items?: JsonSchema;
  [key: string]: unknown;
}

/** Definition of a single MCP tool. */
export interface ToolDefinition {
  name: string;
  description: string;
  scope: ToolScope;
  /** Permissions the caller must hold (all required). */
  requiredPermissions: string[];
  inputSchema: ZodTypeAny;
  outputSchema: ZodTypeAny;
  /** JSON Schema rendering of inputSchema for MCP `tools/list` responses. */
  inputJsonSchema: JsonSchema;
  /** Handler invoked after RBAC + input validation. */
  handler: (input: unknown, context: McpContext) => Promise<McpToolResult>;
}

/** MCP server configuration. */
export interface McpServerConfig {
  name: string;
  version: string;
  /** Read-only tools never mutate external CMS/GA4/GSC state. */
  tools: ToolDefinition[];
}

/** Convert a Zod schema to a JSON Schema subset for MCP clients. */
export function zodToJsonSchema(schema: ZodTypeAny): JsonSchema {
  const def = schema._def;
  const typeName = def.typeName as string;
  const out: JsonSchema = {};

  if (typeName === "ZodObject") {
    out.type = "object";
    // Public `.shape` (Zod 3.25 stores a lazy getter under `_def.shape`).
    const shape = (schema as unknown as { shape: Record<string, ZodTypeAny> }).shape ?? {};
    out.properties = {};
    const required: string[] = [];
    for (const [key, field] of Object.entries(shape)) {
      out.properties[key] = zodToJsonSchema(field);
      // ZodOptional / ZodNullable / ZodDefault wrap inner types; treat as optional.
      const inner = field._def.typeName;
      if (!["ZodOptional", "ZodNullable", "ZodDefault"].includes(inner)) {
        required.push(key);
      }
    }
    if (required.length > 0) out.required = required;
    out.additionalProperties = false;
  } else if (typeName === "ZodString") {
    out.type = "string";
  } else if (typeName === "ZodNumber") {
    out.type = "number";
  } else if (typeName === "ZodBoolean") {
    out.type = "boolean";
  } else if (typeName === "ZodArray") {
    out.type = "array";
    // Zod 3.25 renamed `_def.element` → public `.element` (fallback chain).
    const element =
      (schema as unknown as { element?: ZodTypeAny }).element ??
      (def as unknown as { element?: ZodTypeAny; type?: ZodTypeAny }).element ??
      (def as unknown as { type?: ZodTypeAny }).type;
    out.items = element ? zodToJsonSchema(element) : {};
  } else if (typeName === "ZodEnum") {
    out.type = "string";
    const values =
      (def as unknown as { values?: string[] }).values ??
      (schema as unknown as { options?: string[] }).options ??
      [];
    out.enum = values;
  } else if (typeName === "ZodOptional") {
    const inner =
      (schema as unknown as { unwrap?: () => ZodTypeAny }).unwrap?.() ??
      (def as unknown as { innerType: ZodTypeAny }).innerType;
    return zodToJsonSchema(inner);
  } else if (typeName === "ZodNullable") {
    const inner =
      (schema as unknown as { unwrap?: () => ZodTypeAny }).unwrap?.() ??
      (def as unknown as { innerType: ZodTypeAny }).innerType;
    return zodToJsonSchema(inner);
  } else if (typeName === "ZodDefault") {
    const inner =
      (schema as unknown as { removeDefault?: () => ZodTypeAny }).removeDefault?.() ??
      (def as unknown as { innerType: ZodTypeAny }).innerType;
    return zodToJsonSchema(inner);
  } else if (typeName === "ZodRecord") {
    out.type = "object";
    const valueType =
      (schema as unknown as { valueSchema?: ZodTypeAny }).valueSchema ??
      (def as unknown as { valueType: ZodTypeAny }).valueType;
    out.additionalProperties = valueType ? zodToJsonSchema(valueType) : true;
  } else {
    out.type = "string";
  }
  return out;
}

/** JSON-RPC 2.0 error codes. */
export const MCP_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

/** Shape of an MCP JSON-RPC request (minimal subset). */
export interface McpJsonRpcRequest {
  jsonrpc: string;
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

/** Shape of an MCP JSON-RPC response. */
export interface McpJsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}
