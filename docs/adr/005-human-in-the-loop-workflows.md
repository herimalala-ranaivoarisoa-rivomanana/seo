# ADR-005: Human-in-the-Loop Workflow Engine with Approval Gates

**Status**: Accepted (Phase 0 validated, 2026-12-11)

## Context

CMS mutations (Shopify, WordPress) require human approval. Workflows must support conditional branching, rollback, and audit trail.

## Decision

Custom DAG-based workflow engine in `worker-workflow`. Each execution step can be `AGENT`, `MCP_TOOL`, `CONDITION`, `APPROVAL`, `TRANSFORM`. `APPROVAL` steps pause execution, create a `WorkflowApproval` record (with `beforeState`/`afterState` previews), and notify stakeholders. Approval/rejection resumes execution. Definitions live in `Workflow.definition` (JSON DAG); executions in `WorkflowExecution` + `WorkflowStepExecution`.

## Consequences

- Full audit trail of decisions
- Rollback support via compensating actions (`ROLLED_BACK` status)
- Visual workflow builder possible
- Integrates with existing notification system
- Complex state machine logic
- Long-running executions need persistence (already in PostgreSQL)
