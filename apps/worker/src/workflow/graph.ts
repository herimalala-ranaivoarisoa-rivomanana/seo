/** Pure DAG helpers mirrored from the API (worker cannot import apps/api). */

export interface WorkflowConditionDef {
  field: string;
  op: "eq" | "ne" | "gte" | "lte" | "gt" | "lt" | "contains";
  value: string | number | boolean;
  onTrue: string;
  onFalse: string;
}

export interface WorkflowNodeDef {
  id: string;
  kind: "AGENT" | "MCP_TOOL" | "CONDITION" | "APPROVAL" | "DELAY";
  label: string;
  agentType?: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  condition?: WorkflowConditionDef;
  next?: string;
  onTrue?: string;
  onFalse?: string;
  maxRetries?: number;
  config?: Record<string, unknown>;
}

export interface WorkflowDefinitionDef {
  startNodeId: string;
  nodes: WorkflowNodeDef[];
}

/** Resolves a dot path against a context object. */
export function resolvePath(context: Record<string, unknown>, path: string): unknown {
  let current: unknown = context;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** Evaluates a condition against the execution context. */
export function evaluateCondition(condition: WorkflowConditionDef, context: Record<string, unknown>): boolean {
  const actual = resolvePath(context, condition.field);
  const expected = condition.value;
  switch (condition.op) {
    case "eq":
      return actual === expected;
    case "ne":
      return actual !== expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "contains":
      if (typeof actual === "string" && typeof expected === "string") return actual.includes(expected);
      if (Array.isArray(actual)) return actual.includes(expected);
      return false;
    default:
      return false;
  }
}

/** Finds a node by id. */
export function findNode(definition: WorkflowDefinitionDef, nodeId: string): WorkflowNodeDef | undefined {
  return definition.nodes.find((n) => n.id === nodeId);
}

/** Parses/validates a stored workflow definition JSON. */
export function parseWorkflowDefinition(raw: unknown): WorkflowDefinitionDef {
  if (raw === null || typeof raw !== "object") throw new Error("Workflow definition is missing");
  const def = raw as { startNodeId?: unknown; nodes?: unknown };
  if (typeof def.startNodeId !== "string" || !Array.isArray(def.nodes)) {
    throw new Error("Workflow definition must contain startNodeId and nodes[]");
  }
  return def as unknown as WorkflowDefinitionDef;
}
