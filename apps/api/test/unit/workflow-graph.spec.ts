import { describe, expect, it } from "vitest";
import {
  evaluateCondition,
  findNode,
  nextNodeId,
  resolvePath,
  validateWorkflowDefinition,
} from "../../src/workflows/workflow-graph.js";
import type { WorkflowDefinitionInput } from "@seo/validators";

const validDefinition: WorkflowDefinitionInput = {
  startNodeId: "audit",
  nodes: [
    { id: "audit", kind: "AGENT", label: "Audit", agentType: "TECHNICAL_SEO", next: "gate" },
    {
      id: "gate",
      kind: "CONDITION",
      label: "Data?",
      condition: { field: "steps.audit.output.status", op: "eq", value: "COMPLETED", onTrue: "strategy", onFalse: "end" },
    },
    { id: "strategy", kind: "AGENT", label: "Strategy", agentType: "SEO_STRATEGY" },
    { id: "end", kind: "DELAY", label: "End", config: { seconds: 0 } },
  ],
};

describe("validateWorkflowDefinition", () => {
  it("accepts a well-formed DAG", () => {
    expect(validateWorkflowDefinition(validDefinition)).toEqual([]);
  });

  it("rejects duplicate node ids, unknown start and dangling targets", () => {
    const broken: WorkflowDefinitionInput = {
      startNodeId: "missing",
      nodes: [
        { id: "a", kind: "AGENT", label: "A", agentType: "TECHNICAL_SEO", next: "ghost" },
        { id: "a", kind: "DELAY", label: "dup" },
      ],
    };
    const errors = validateWorkflowDefinition(broken);
    expect(errors.join(" ")).toContain("duplicate node id 'a'");
    expect(errors.join(" ")).toContain("startNodeId 'missing'");
    expect(errors.join(" ")).toContain("unknown node 'ghost'");
  });

  it("rejects AGENT nodes without agentType and CONDITION nodes without condition", () => {
    const broken: WorkflowDefinitionInput = {
      startNodeId: "a",
      nodes: [
        { id: "a", kind: "AGENT", label: "A" },
        { id: "b", kind: "CONDITION", label: "B" },
      ],
    };
    const errors = validateWorkflowDefinition(broken).join(" ");
    expect(errors).toContain("AGENT kind requires agentType");
    expect(errors).toContain("CONDITION kind requires condition");
  });
});

describe("evaluateCondition + resolvePath", () => {
  const context = {
    steps: {
      opportunities: { output: { total: 3, synced: true, label: "ready" } },
    },
    input: { minVolume: 100 },
  };

  it("resolves dot paths into nested step outputs", () => {
    expect(resolvePath(context, "steps.opportunities.output.total")).toBe(3);
    expect(resolvePath(context, "steps.nope.output.total")).toBeUndefined();
  });

  it("supports eq/gte/contains operators against step outputs", () => {
    expect(evaluateCondition({ field: "steps.opportunities.output.synced", op: "eq", value: true, onTrue: "a", onFalse: "b" }, context)).toBe(true);
    expect(evaluateCondition({ field: "steps.opportunities.output.total", op: "gte", value: 1, onTrue: "a", onFalse: "b" }, context)).toBe(true);
    expect(evaluateCondition({ field: "steps.opportunities.output.total", op: "gte", value: 10, onTrue: "a", onFalse: "b" }, context)).toBe(false);
    expect(evaluateCondition({ field: "steps.opportunities.output.label", op: "contains", value: "ead", onTrue: "a", onFalse: "b" }, context)).toBe(true);
  });

  it("selects branches via nextNodeId", () => {
    const gate = findNode(validDefinition, "gate");
    expect(gate).toBeDefined();
    expect(nextNodeId(gate as NonNullable<typeof gate>, true)).toBe("strategy");
    expect(nextNodeId(gate as NonNullable<typeof gate>, false)).toBe("end");
    const audit = findNode(validDefinition, "audit");
    expect(nextNodeId(audit as NonNullable<typeof audit>)).toBe("gate");
    const strategy = findNode(validDefinition, "strategy");
    expect(nextNodeId(strategy as NonNullable<typeof strategy>)).toBeUndefined();
  });
});
