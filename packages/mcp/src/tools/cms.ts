/** CMS MCP tools: read catalog data; mutations only PROPOSE changes behind HITL approval. */

import { z } from "zod";
import type { ToolDefinition } from "../types.js";
import { zodToJsonSchema } from "../types.js";
import { tenantPrisma, withToolDb } from "./_db.js";

const IntegrationIdSchema = z.string().cuid();
const CatalogItemIdSchema = z.string().cuid();
const LimitSchema = z.coerce.number().int().min(1).max(500).default(100);

const catalogInput = z.object({
  integrationId: IntegrationIdSchema.describe("Integration whose catalog to read"),
  limit: LimitSchema,
});
const catalogItemSchema = z.object({
  id: z.string(), externalId: z.string(), kind: z.string(), title: z.string(),
  url: z.string().nullable(), handle: z.string().nullable(),
  seoTitle: z.string().nullable(), seoDescription: z.string().nullable(),
  price: z.number().nullable(), currency: z.string().nullable(), available: z.boolean(),
});
const catalogOutput = z.object({
  items: z.array(catalogItemSchema),
  total: z.number(),
  message: z.string(),
});

const updateMetadataInput = z.object({
  integrationId: IntegrationIdSchema,
  catalogItemId: CatalogItemIdSchema,
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().min(1).max(2000).optional(),
});
const updateDescriptionInput = z.object({
  integrationId: IntegrationIdSchema,
  catalogItemId: CatalogItemIdSchema,
  description: z.string().trim().min(1).max(5000),
});
const proposalOutput = z.object({
  changeId: z.string(),
  status: z.string(),
  catalogItemId: z.string(),
  externalId: z.string(),
  message: z.string(),
});

type CatalogInput = z.infer<typeof catalogInput>;

function toCatalogView(item: {
  id: string; externalId: string; kind: string; title: string; url: string | null; handle: string | null;
  seoTitle: string | null; seoDescription: string | null; price: number | null; currency: string | null; available: boolean;
}) {
  return item;
}

async function proposeChange(
  context: { organizationId: string; actorId: string },
  args: { integrationId: string; catalogItemId: string; afterState: Record<string, unknown> },
): Promise<{ ok: true; data: z.infer<typeof proposalOutput> } | { ok: false; error: string }> {
  return withToolDb(context, async () => {
    const prisma = tenantPrisma();
    const integration = await prisma.integration.findFirst({
      where: { id: args.integrationId },
      select: { id: true, type: true },
    });
    if (!integration) return { ok: false as const, error: "Integration not found" };
    const item = await prisma.catalogItem.findFirst({
      where: { id: args.catalogItemId, integrationId: args.integrationId },
      select: { id: true, externalId: true, kind: true, title: true, url: true, seoTitle: true, seoDescription: true, description: true },
    });
    if (!item) return { ok: false as const, error: "Catalog item not found for this integration — run a sync first" };
    const beforeState: Record<string, unknown> = {
      title: item.seoTitle ?? item.title,
      description: item.seoDescription ?? item.description ?? "",
    };
    const change = await prisma.cmsMetadataChange.create({
      data: {
        organizationId: context.organizationId,
        integrationId: integration.id,
        catalogItemId: item.id,
        targetType: `${integration.type}_${item.kind}`,
        externalId: item.externalId,
        ...(item.url ? { url: item.url } : {}),
        beforeState,
        afterState: args.afterState,
        status: "PENDING_APPROVAL",
        requestedBy: context.actorId,
      },
      select: { id: true, status: true, catalogItemId: true, externalId: true },
    });
    return {
      ok: true as const,
      data: {
        changeId: change.id,
        status: change.status,
        catalogItemId: change.catalogItemId ?? item.id,
        externalId: change.externalId,
        message: "Change proposed and BLOCKED behind human approval (HITL): no CMS mutation has been executed. A human must approve it in the Workflows/Integrations approval queue first.",
      },
    };
  });
}

export const cmsTools: ToolDefinition[] = [
  {
    name: "get_products",
    description: "Lists imported CMS products (Shopify/WP catalog items of kind PRODUCT) for an integration.",
    scope: "read",
    requiredPermissions: ["integration:read"],
    inputSchema: catalogInput,
    outputSchema: catalogOutput,
    inputJsonSchema: zodToJsonSchema(catalogInput),
    async handler(input, context) {
      const { integrationId, limit } = input as CatalogInput;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const items = await prisma.catalogItem.findMany({
          where: { integrationId, kind: "PRODUCT" },
          orderBy: { updatedAt: "desc" },
          take: limit,
          select: {
            id: true, externalId: true, kind: true, title: true, url: true, handle: true,
            seoTitle: true, seoDescription: true, price: true, currency: true, available: true,
          },
        });
        const mapped = items.map(toCatalogView);
        return { ok: true, data: { items: mapped, total: mapped.length, message: `${mapped.length} product(s)` } };
      });
    },
  },
  {
    name: "get_pages",
    description: "Lists imported CMS pages/posts/articles for an integration.",
    scope: "read",
    requiredPermissions: ["integration:read"],
    inputSchema: catalogInput,
    outputSchema: catalogOutput,
    inputJsonSchema: zodToJsonSchema(catalogInput),
    async handler(input, context) {
      const { integrationId, limit } = input as CatalogInput;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const items = await prisma.catalogItem.findMany({
          where: { integrationId, kind: { in: ["PAGE", "POST", "ARTICLE"] } },
          orderBy: { updatedAt: "desc" },
          take: limit,
          select: {
            id: true, externalId: true, kind: true, title: true, url: true, handle: true,
            seoTitle: true, seoDescription: true, price: true, currency: true, available: true,
          },
        });
        const mapped = items.map(toCatalogView);
        return { ok: true, data: { items: mapped, total: mapped.length, message: `${mapped.length} page(s)/post(s)` } };
      });
    },
  },
  {
    name: "update_metadata",
    description: "Proposes SEO title/description changes for a catalog item. NEVER mutates the CMS directly: creates a PENDING_APPROVAL change requiring human approval (HITL).",
    scope: "write",
    requiredPermissions: ["integration:sync"],
    inputSchema: updateMetadataInput,
    outputSchema: proposalOutput,
    inputJsonSchema: zodToJsonSchema(updateMetadataInput),
    async handler(input, context) {
      const { integrationId, catalogItemId, title, description } = input as z.infer<typeof updateMetadataInput>;
      if (title === undefined && description === undefined) {
        return { ok: false, error: "Provide at least one of `title` or `description`" };
      }
      const afterState: Record<string, unknown> = {};
      if (title !== undefined) afterState.title = title;
      if (description !== undefined) afterState.description = description;
      return proposeChange(context, { integrationId, catalogItemId, afterState });
    },
  },
  {
    name: "update_product_description",
    description: "Proposes a new product description for a PRODUCT catalog item. BLOCKED behind human approval (HITL); no CMS mutation is executed.",
    scope: "write",
    requiredPermissions: ["integration:sync"],
    inputSchema: updateDescriptionInput,
    outputSchema: proposalOutput,
    inputJsonSchema: zodToJsonSchema(updateDescriptionInput),
    async handler(input, context) {
      const { integrationId, catalogItemId, description } = input as z.infer<typeof updateDescriptionInput>;
      return withToolDb(context, async () => {
        const prisma = tenantPrisma();
        const item = await prisma.catalogItem.findFirst({
          where: { id: catalogItemId, integrationId },
          select: { kind: true },
        });
        if (!item) return { ok: false, error: "Catalog item not found for this integration" };
        if (item.kind !== "PRODUCT") return { ok: false, error: `Item kind is ${item.kind}, expected PRODUCT` };
        return proposeChange(context, { integrationId, catalogItemId, afterState: { description } });
      });
    },
  },
];
