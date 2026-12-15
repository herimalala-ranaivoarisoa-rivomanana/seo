/** The 5 core workflow templates (Module 6), seeded per organization as Workflow rows. */

import type { WorkflowDefinitionInput } from "@seo/validators";

export interface WorkflowTemplate {
  name: string;
  description: string;
  definition: WorkflowDefinitionInput;
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    name: "Automatic SEO Audit",
    description:
      "Runs the Technical SEO Agent over the latest crawl evidence, then the SEO Strategy Agent consolidates findings into prioritized recommendations.",
    definition: {
      startNodeId: "technical-audit",
      nodes: [
        {
          id: "technical-audit",
          kind: "AGENT",
          label: "Technical SEO audit",
          agentType: "TECHNICAL_SEO",
          next: "strategy",
          maxRetries: 1,
        },
        {
          id: "strategy",
          kind: "AGENT",
          label: "Strategy consolidation",
          agentType: "SEO_STRATEGY",
          maxRetries: 1,
        },
      ],
    },
  },
  {
    name: "Keyword Opportunity Discovery",
    description:
      "Reads keyword opportunities from tracked data; when opportunities exist, the Keyword Research Agent verifies them and proposes targeting actions.",
    definition: {
      startNodeId: "opportunities",
      nodes: [
        {
          id: "opportunities",
          kind: "MCP_TOOL",
          label: "Find keyword opportunities",
          toolName: "get_keyword_opportunities",
          next: "gate",
        },
        {
          id: "gate",
          kind: "CONDITION",
          label: "Opportunities found?",
          condition: {
            field: "steps.opportunities.output.total",
            op: "gte",
            value: 1,
            onTrue: "research",
            onFalse: "end-empty",
          },
        },
        {
          id: "research",
          kind: "AGENT",
          label: "Keyword research verification",
          agentType: "KEYWORD_RESEARCH",
        },
        {
          id: "end-empty",
          kind: "DELAY",
          label: "End — no opportunities met the thresholds",
          config: { seconds: 0 },
        },
      ],
    },
  },
  {
    name: "Product Optimization",
    description:
      "The E-commerce SEO Agent proposes CMS metadata/product-description changes (created PENDING_APPROVAL, nothing mutates the CMS). A mandatory human approval step gates application; approval applies the change and resumes the workflow.",
    definition: {
      startNodeId: "propose",
      nodes: [
        {
          id: "propose",
          kind: "AGENT",
          label: "E-commerce agent proposes optimizations",
          agentType: "ECOMMERCE_SEO",
          next: "approval",
          maxRetries: 1,
        },
        {
          id: "approval",
          kind: "APPROVAL",
          label: "Human approval of CMS changes",
          config: { changeSource: "agentOutput" },
          next: "done",
        },
        { id: "done", kind: "DELAY", label: "End", config: { seconds: 0 } },
      ],
    },
  },
  {
    name: "SEO Monitoring",
    description:
      "Detects search-performance anomalies (14d vs prior 14d); when data is synced, the Technical SEO Agent investigates and recommends fixes.",
    definition: {
      startNodeId: "detect",
      nodes: [
        {
          id: "detect",
          kind: "MCP_TOOL",
          label: "Detect anomalies",
          toolName: "detect_anomalies",
          next: "gate",
        },
        {
          id: "gate",
          kind: "CONDITION",
          label: "Search data available?",
          condition: {
            field: "steps.detect.output.synced",
            op: "eq",
            value: true,
            onTrue: "investigate",
            onFalse: "end-nosync",
          },
        },
        {
          id: "investigate",
          kind: "AGENT",
          label: "Technical investigation",
          agentType: "TECHNICAL_SEO",
        },
        {
          id: "end-nosync",
          kind: "DELAY",
          label: "End — no synced data in window",
          config: { seconds: 0 },
        },
      ],
    },
  },
  {
    name: "GEO Monitoring",
    description:
      "Reads top queries, then the GEO Agent analyzes visibility trends and anomaly signals and proposes generative-engine actions.",
    definition: {
      startNodeId: "queries",
      nodes: [
        {
          id: "queries",
          kind: "MCP_TOOL",
          label: "Read top queries",
          toolName: "get_top_queries",
          next: "geo",
        },
        {
          id: "geo",
          kind: "AGENT",
          label: "GEO visibility analysis",
          agentType: "GEO",
          maxRetries: 1,
        },
      ],
    },
  },
];
