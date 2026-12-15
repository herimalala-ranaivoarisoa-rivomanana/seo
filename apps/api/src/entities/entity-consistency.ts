/**
 * Cross-page entity consistency checks (pure, Module 4).
 * Alerts are heuristic hygiene signals — never presented as ranking verdicts.
 */

export interface ConsistencyEntityInput {
  id: string;
  name: string;
  type: string;
  description?: string | null;
  canonicalUrl?: string | null;
  identifiers?: { sameAs?: unknown; wikidata?: unknown; schemaUrl?: unknown } | null;
  mentionCount: number;
}

export interface ConsistencyAlert {
  type: "MISSING_IDENTIFIER" | "DUPLICATE_ENTITY_NAME" | "MISSING_DESCRIPTION" | "NEVER_MENTIONED";
  severity: "LOW" | "MEDIUM" | "INFO";
  entityId: string | null;
  entityName: string | null;
  description: string;
  suggestion: string;
}

function normalizedName(name: string): string {
  return name.trim().toLowerCase();
}

/** Evaluates registry hygiene: identifiers, duplicates, descriptions, mention coverage. */
export function checkConsistency(entities: ConsistencyEntityInput[]): ConsistencyAlert[] {
  const alerts: ConsistencyAlert[] = [];

  const byName = new Map<string, ConsistencyEntityInput[]>();
  for (const entity of entities) {
    const key = normalizedName(entity.name);
    const list = byName.get(key) ?? [];
    list.push(entity);
    byName.set(key, list);
  }
  for (const [name, group] of byName) {
    if (group.length > 1) {
      alerts.push({
        type: "DUPLICATE_ENTITY_NAME",
        severity: "MEDIUM",
        entityId: null,
        entityName: group[0]?.name ?? name,
        description: `${group.length} registry entities share the name “${group[0]?.name ?? name}” (${group.map((e) => e.type).join(", ")}). Ambiguous entities split mention tracking and Schema.org alignment.`,
        suggestion: "Merge duplicates into one canonical entity (keep the most specific type) and re-point relationships/mentions.",
      });
    }
  }

  for (const entity of entities) {
    const sameAs = Array.isArray(entity.identifiers?.sameAs)
      ? (entity.identifiers.sameAs as unknown[]).filter((v) => typeof v === "string" && v.trim().length > 0)
      : [];
    const wikidata = typeof entity.identifiers?.wikidata === "string" ? entity.identifiers.wikidata : "";
    if (sameAs.length === 0 && wikidata.trim().length === 0) {
      alerts.push({
        type: "MISSING_IDENTIFIER",
        severity: "LOW",
        entityId: entity.id,
        entityName: entity.name,
        description: `Entity “${entity.name}” (${entity.type}) has no verifiable external identifier (sameAs / Wikidata). Without it, search engines cannot confidently disambiguate this entity.`,
        suggestion: "Add sameAs links (official profiles, Wikidata item, Crunchbase/LinkedIn where applicable) to the entity identifiers.",
      });
    }
    if (!entity.description || entity.description.trim().length === 0) {
      alerts.push({
        type: "MISSING_DESCRIPTION",
        severity: "LOW",
        entityId: entity.id,
        entityName: entity.name,
        description: `Entity “${entity.name}” has no description. A one-line definition helps both users and answer engines understand what the entity is.`,
        suggestion: "Add a concise factual description of the entity.",
      });
    }
    if (entity.mentionCount === 0) {
      alerts.push({
        type: "NEVER_MENTIONED",
        severity: "INFO",
        entityId: entity.id,
        entityName: entity.name,
        description: `Entity “${entity.name}” is registered but has no detected mentions on crawled pages. It may be unused, renamed, or only present in unstructured text the extractor cannot see.`,
        suggestion: "Verify the entity still exists on the site; mention it explicitly on relevant pages or remove the registry entry.",
      });
    }
  }
  return alerts;
}
