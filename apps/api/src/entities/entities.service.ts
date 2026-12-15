import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { TenantRecordNotFoundError } from "@seo/prisma";
import type { CursorPagination } from "@seo/types";
import type {
  CreateEntityInput,
  CreateEntityMentionInput,
  CreateEntityRelationshipInput,
  UpdateEntityInput,
} from "@seo/validators";
import { cursorArgs, paginateRows } from "../common/utils/pagination.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { checkConsistency } from "./entity-consistency.js";

const SCHEMA_TYPE_TO_ENTITY_TYPE: Record<string, string> = {
  Organization: "ORGANIZATION",
  LocalBusiness: "ORGANIZATION",
  Brand: "BRAND",
  Product: "PRODUCT",
  Person: "PERSON",
  SoftwareApplication: "SOFTWARE",
  Service: "SERVICE",
  Industry: "INDUSTRY",
  Place: "LOCATION",
  City: "LOCATION",
  Country: "LOCATION",
  Store: "BRAND",
};

interface FoundSchemaEntity {
  entityType: string;
  name: string;
  sameAs: string[];
  canonicalUrl?: string;
  brandName?: string;
}

/** Walks stored structured-data objects collecting registry-shaped entities. */
function collectSchemaEntities(schemas: unknown): FoundSchemaEntity[] {
  const found: FoundSchemaEntity[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const rawType = record["@type"];
    const types = (Array.isArray(rawType) ? rawType : [rawType]).filter(
      (t): t is string => typeof t === "string",
    );
    for (const raw of types) {
      const entityType = SCHEMA_TYPE_TO_ENTITY_TYPE[raw];
      if (!entityType) continue;
      const nameValue =
        typeof record["name"] === "string"
          ? record["name"]
          : typeof record["headline"] === "string"
            ? record["headline"]
            : typeof record["title"] === "string"
              ? record["title"]
              : null;
      if (!nameValue || nameValue.trim().length === 0) continue;
      const sameAs = Array.isArray(record["sameAs"])
        ? (record["sameAs"] as unknown[]).filter((v): v is string => typeof v === "string")
        : typeof record["sameAs"] === "string"
          ? [record["sameAs"] as string]
          : [];
      const brand = record["brand"];
      const brandName =
        brand !== null && typeof brand === "object" && typeof (brand as Record<string, unknown>)["name"] === "string"
          ? ((brand as Record<string, unknown>)["name"] as string)
          : typeof brand === "string"
            ? brand
            : undefined;
      found.push({
        entityType,
        name: nameValue.trim(),
        sameAs,
        ...(typeof record["url"] === "string" ? { canonicalUrl: record["url"] as string } : {}),
        ...(brandName ? { brandName } : {}),
      });
    }
    for (const nested of Object.values(record)) visit(nested);
  };
  visit(schemas);
  return found;
}

/**
 * Entity registry & internal knowledge graph (Module 4):
 * Organization/Brand/Product/Person/Software/Service/Industry/Location
 * entities extracted from crawl structured data, cross-page mention
 * tracking, relationship edges, and consistency alerts (identifiers,
 * duplicates, descriptions, never-mentioned).
 */
@Injectable()
export class EntitiesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async assertProject(organizationId: string, actorId: string, projectId: string): Promise<void> {
    const project = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.project.findFirst({ where: { id: projectId }, select: { id: true } }),
    );
    if (!project) throw new NotFoundException("Project not found");
  }

  private async getEntityOr404(organizationId: string, actorId: string, entityId: string) {
    const entity = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entity.findFirst({
        where: { id: entityId },
        include: { _count: { select: { mentions: true, relsFrom: true, relsTo: true } } },
      }),
    );
    if (!entity) throw new NotFoundException("Entity not found");
    return entity;
  }

  async create(organizationId: string, actorId: string, projectId: string, input: CreateEntityInput) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entity.create({
        data: {
          organizationId,
          projectId,
          name: input.name,
          type: input.type,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.canonicalUrl !== undefined ? { canonicalUrl: input.canonicalUrl } : {}),
          identifiers: (input.identifiers ?? {}) as never,
        },
      }),
    );
  }

  async list(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entity.findMany({
        where: { OR: [{ projectId }, { projectId: null }] },
        include: { _count: { select: { mentions: true, relsFrom: true, relsTo: true } } },
        orderBy: [{ type: "asc" }, { name: "asc" }],
        take: 500,
      }),
    );
  }

  async get(organizationId: string, actorId: string, entityId: string) {
    return this.getEntityOr404(organizationId, actorId, entityId);
  }

  async update(organizationId: string, actorId: string, entityId: string, input: UpdateEntityInput) {
    try {
      return await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.entity.update({
          where: { id: entityId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.type !== undefined ? { type: input.type } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.canonicalUrl !== undefined ? { canonicalUrl: input.canonicalUrl } : {}),
            ...(input.identifiers !== undefined ? { identifiers: input.identifiers as never } : {}),
          },
          include: { _count: { select: { mentions: true, relsFrom: true } } },
        }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Entity not found");
      throw error;
    }
  }

  async remove(organizationId: string, actorId: string, entityId: string): Promise<void> {
    try {
      await this.prisma.withOrganization(organizationId, actorId, async () =>
        this.prisma.tenant.entity.delete({ where: { id: entityId } }),
      );
    } catch (error) {
      if (error instanceof TenantRecordNotFoundError) throw new NotFoundException("Entity not found");
      throw error;
    }
  }

  /**
   * Extracts entities from stored structured data for a website, upserts
   * registry rows, records page mentions (title/H1/headings contain the
   * entity name) and co-occurrence/brand relationships.
   */
  async extract(organizationId: string, actorId: string, websiteId: string) {
    const website = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.website.findFirst({
        where: { id: websiteId },
        select: { id: true, projectId: true },
      }),
    );
    if (!website) throw new NotFoundException("Website not found");

    const data = await this.prisma.withOrganization(organizationId, actorId, async () => {
      const [pages, analyses] = await Promise.all([
        this.prisma.tenant.websitePage.findMany({
          where: { websiteId },
          select: { id: true, url: true, title: true, h1: true, headings: true },
          take: 5_000,
        }),
        this.prisma.tenant.structuredDataAnalysis.findMany({
          where: { websiteId },
          select: { pageId: true, schemas: true },
          take: 5_000,
        }),
      ]);
      return { pages, analyses };
    });

    const foundByKey = new Map<string, FoundSchemaEntity & { pageIds: Set<string> }>();
    for (const analysis of data.analyses) {
      for (const found of collectSchemaEntities(analysis.schemas)) {
        const key = `${found.entityType}|${found.name.toLowerCase()}`;
        const existing = foundByKey.get(key);
        if (existing) {
          existing.pageIds.add(analysis.pageId);
          for (const link of found.sameAs) if (!existing.sameAs.includes(link)) existing.sameAs.push(link);
        } else {
          foundByKey.set(key, { ...found, pageIds: new Set([analysis.pageId]) });
        }
      }
    }

    let entitiesUpserted = 0;
    let mentionsCreated = 0;
    let relationshipsCreated = 0;
    const entityIdByKey = new Map<string, string>();

    await this.prisma.withOrganization(organizationId, actorId, async () => {
      for (const [key, found] of foundByKey) {
        const wikidata = found.sameAs.find((s) => s.includes("wikidata.org"));
        const identifiers = {
          sameAs: found.sameAs,
          ...(wikidata ? { wikidata } : {}),
        };
        const existing = await this.prisma.tenant.entity.findFirst({
          where: { name: found.name, type: found.entityType as never, projectId: website.projectId },
          select: { id: true, identifiers: true },
        });
        let entityId: string;
        if (existing) {
          const prior = (existing.identifiers ?? {}) as { sameAs?: string[] };
          const mergedSameAs = [...new Set([...(prior.sameAs ?? []), ...found.sameAs])];
          await this.prisma.tenant.entity.update({
            where: { id: existing.id },
            data: {
              identifiers: { sameAs: mergedSameAs, ...(wikidata ? { wikidata } : {}) } as never,
              ...(found.canonicalUrl ? { canonicalUrl: found.canonicalUrl } : {}),
            },
          });
          entityId = existing.id;
        } else {
          const created = await this.prisma.tenant.entity.create({
            data: {
              organizationId,
              projectId: website.projectId,
              name: found.name,
              type: found.entityType as never,
              identifiers: identifiers as never,
              ...(found.canonicalUrl ? { canonicalUrl: found.canonicalUrl } : {}),
            },
          });
          entityId = created.id;
        }
        entityIdByKey.set(key, entityId);
        entitiesUpserted += 1;

        // Brand relationship from Product.brand.
        if (found.brandName) {
          const brandKey = `BRAND|${found.brandName.toLowerCase()}`;
          let brandId = entityIdByKey.get(brandKey);
          if (!brandId) {
            const brandExisting = await this.prisma.tenant.entity.findFirst({
              where: { name: found.brandName, type: "BRAND" as never, projectId: website.projectId },
              select: { id: true },
            });
            brandId =
              brandExisting?.id ??
              (await this.prisma.tenant.entity.create({
                data: { organizationId, projectId: website.projectId, name: found.brandName, type: "BRAND" as never },
              })).id;
            entityIdByKey.set(brandKey, brandId);
            entitiesUpserted += 1;
          }
          const rel = await this.prisma.tenant.entityRelationship.upsert({
            where: { fromEntityId_toEntityId_type: { fromEntityId: entityId, toEntityId: brandId, type: "brand" } },
            create: {
              organizationId,
              fromEntityId: entityId,
              toEntityId: brandId,
              type: "brand",
              evidence: { source: "structured-data-brand" },
            },
            update: {},
          });
          void rel;
          relationshipsCreated += 1;
        }
      }

      // Mentions: entity name appears in page title/H1/headings.
      for (const page of data.pages) {
        const headings = Array.isArray(page.headings)
          ? (page.headings as Array<{ text?: string }>).map((h) => h.text ?? "")
          : [];
        const haystack = `${page.title ?? ""} ${page.h1 ?? ""} ${headings.join(" ")}`.toLowerCase();
        for (const [key, entityId] of entityIdByKey) {
          const name = key.split("|").slice(1).join("|");
          if (!haystack.includes(name)) continue;
          const existingMention = await this.prisma.tenant.entityMention.findFirst({
            where: { entityId, pageId: page.id },
            select: { id: true },
          });
          if (!existingMention) {
            await this.prisma.tenant.entityMention.create({
              data: {
                organizationId,
                entityId,
                projectId: website.projectId,
                pageId: page.id,
                sourceUrl: page.url,
                mentionText: name,
              },
            });
            mentionsCreated += 1;
          }
        }
      }

      // Co-occurrence relationships (entities found on the same page).
      const byPage = new Map<string, string[]>();
      for (const [key, found] of foundByKey) {
        const entityId = entityIdByKey.get(key);
        if (!entityId) continue;
        for (const pageId of found.pageIds) {
          const list = byPage.get(pageId) ?? [];
          list.push(entityId);
          byPage.set(pageId, list);
        }
      }
      for (const entityIds of byPage.values()) {
        const unique = [...new Set(entityIds)];
        for (let i = 0; i < unique.length; i += 1) {
          for (let j = i + 1; j < unique.length && j < i + 6; j += 1) {
            await this.prisma.tenant.entityRelationship.upsert({
              where: {
                fromEntityId_toEntityId_type: { fromEntityId: unique[i] as string, toEntityId: unique[j] as string, type: "relatedTo" },
              },
              create: {
                organizationId,
                fromEntityId: unique[i] as string,
                toEntityId: unique[j] as string,
                type: "relatedTo",
                evidence: { source: "co-occurrence" },
              },
              update: {},
            });
            relationshipsCreated += 1;
          }
        }
      }
    });

    return { websiteId, entitiesFound: foundByKey.size, entitiesUpserted, mentionsCreated, relationshipsTouched: relationshipsCreated };
  }

  /** Internal knowledge graph payload (nodes + edges) for a project. */
  async graph(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const [entities, relationships] = await this.prisma.withOrganization(organizationId, actorId, async () =>
      Promise.all([
        this.prisma.tenant.entity.findMany({
          where: { OR: [{ projectId }, { projectId: null }] },
          include: { _count: { select: { mentions: true } } },
          orderBy: [{ type: "asc" }, { name: "asc" }],
          take: 500,
        }),
        this.prisma.tenant.entityRelationship.findMany({
          where: { fromEntity: { OR: [{ projectId }, { projectId: null }] } },
          take: 1_000,
        }),
      ]),
    );
    const ids = new Set(entities.map((e) => e.id));
    return {
      projectId,
      nodes: entities.map((e) => ({
        id: e.id,
        name: e.name,
        type: e.type,
        description: e.description,
        canonicalUrl: e.canonicalUrl,
        identifiers: e.identifiers,
        mentionCount: e._count.mentions,
      })),
      edges: relationships
        .filter((r) => ids.has(r.fromEntityId) && ids.has(r.toEntityId))
        .map((r) => ({ id: r.id, fromEntityId: r.fromEntityId, toEntityId: r.toEntityId, type: r.type })),
    };
  }

  /** Cross-page consistency alerts for a project's registry. */
  async consistency(organizationId: string, actorId: string, projectId: string) {
    await this.assertProject(organizationId, actorId, projectId);
    const entities = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entity.findMany({
        where: { OR: [{ projectId }, { projectId: null }] },
        include: { _count: { select: { mentions: true } } },
        take: 500,
      }),
    );
    const alerts = checkConsistency(
      entities.map((e) => ({
        id: e.id,
        name: e.name,
        type: e.type,
        description: e.description,
        canonicalUrl: e.canonicalUrl,
        identifiers: (e.identifiers ?? null) as { sameAs?: unknown; wikidata?: unknown; schemaUrl?: unknown } | null,
        mentionCount: e._count.mentions,
      })),
    );
    return { projectId, entityCount: entities.length, alerts };
  }

  async createRelationship(
    organizationId: string,
    actorId: string,
    fromEntityId: string,
    input: CreateEntityRelationshipInput,
  ) {
    if (fromEntityId === input.toEntityId) {
      throw new BadRequestException("An entity cannot relate to itself");
    }
    await this.getEntityOr404(organizationId, actorId, fromEntityId);
    await this.getEntityOr404(organizationId, actorId, input.toEntityId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entityRelationship.create({
        data: {
          organizationId,
          fromEntityId,
          toEntityId: input.toEntityId,
          type: input.type,
        },
      }),
    );
  }

  async removeRelationship(organizationId: string, actorId: string, relationshipId: string): Promise<void> {
    const found = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entityRelationship.findFirst({ where: { id: relationshipId }, select: { id: true } }),
    );
    if (!found) throw new NotFoundException("Entity relationship not found");
    await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entityRelationship.delete({ where: { id: relationshipId } }),
    );
  }

  async listMentions(organizationId: string, actorId: string, entityId: string, pagination: CursorPagination) {
    await this.getEntityOr404(organizationId, actorId, entityId);
    const rows = await this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entityMention.findMany({
        where: { entityId },
        ...cursorArgs(pagination),
      }),
    );
    return paginateRows(rows, pagination);
  }

  async createMention(organizationId: string, actorId: string, entityId: string, input: CreateEntityMentionInput) {
    const entity = await this.getEntityOr404(organizationId, actorId, entityId);
    return this.prisma.withOrganization(organizationId, actorId, async () =>
      this.prisma.tenant.entityMention.create({
        data: {
          organizationId,
          entityId,
          ...(entity.projectId ? { projectId: entity.projectId } : {}),
          ...(input.pageId ? { pageId: input.pageId } : {}),
          sourceUrl: input.sourceUrl,
          ...(input.mentionText ? { mentionText: input.mentionText } : {}),
          ...(input.sentiment ? { sentiment: input.sentiment } : {}),
        },
      }),
    );
  }
}
