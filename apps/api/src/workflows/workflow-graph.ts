/** Pure DAG helpers for workflow definitions (unit-tested, no I/O). */

import type { WorkflowDefinitionInput, WorkflowNodeInput } from "@seo/validators";

type WorkflowConditionInput = NonNullable<WorkflowNodeInput["condition"]>;

/** Resolves a dot path ("steps.audit.output.total") against a context object. */
export function resolvePath(context: Record<string, unknown>, path: string): unknown {
  let current: unknown = context;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** Evaluates a condition node against the execution context. */
export function evaluateCondition(condition: WorkflowConditionInput, context: Record<string, unknown>): boolean {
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

/** Validates a workflow definition graph; returns human-readable errors (empty = valid). */
export function validateWorkflowDefinition(definition: WorkflowDefinitionInput): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const node of definition.nodes) {
    if (ids.has(node.id)) errors.push(`duplicate node id '${node.id}'`);
    ids.add(node.id);
  }
  const exists = (id: string | undefined, from: string, label: string) => {
    if (id !== undefined && !ids.has(id)) errors.push(`node '${from}': ${label} targets unknown node '${id}'`);
  };
  if (!ids.has(definition.startNodeId)) {
    errors.push(`startNodeId '${definition.startNodeId}' does not exist`);
  }
  for (const node of definition.nodes) {
    exists(node.next, node.id, "next");
    exists(node.onTrue, node.id, "onTrue");
    exists(node.onFalse, node.id, "onFalse");
    if (node.condition) {
      exists(node.condition.onTrue, node.id, "condition.onTrue");
      exists(node.condition.onFalse, node.id, "condition.onFalse");
    }
    if (node.kind === "AGENT" && !node.agentType) errors.push(`node '${node.id}': AGENT kind requires agentType`);
    if (node.kind === "MCP_TOOL" && !node.toolName) errors.push(`node '${node.id}': MCP_TOOL kind requires toolName`);
    if (node.kind === "CONDITION" && !node.condition) errors.push(`node '${node.id}': CONDITION kind requires condition`);
    if (node.kind === "CONDITION" && node.condition && node.condition.onTrue === node.condition.onFalse) {
      errors.push(`node '${node.id}': condition branches must differ`);
    }
  }
  return errors;
}

/** Finds a node by id. */
export function findNode(definition: WorkflowDefinitionInput, nodeId: string): WorkflowNodeInput | undefined {
  return definition.nodes.find((n) => n.id === nodeId);
}

/** Next node after a successful step (condition-aware). */
export function nextNodeId(node: WorkflowNodeInput, conditionResult?: boolean): string | undefined {
  if (node.kind === "CONDITION") {
    return conditionResult ? node.condition?.onTrue : node.condition?.onFalse;
  }
  return node.next;
}
