/**
 * Converts an organization name into a URL-safe slug.
 * Pure function (unit-tested); uniqueness is enforced by the caller against
 * the `Organization.slug` unique constraint.
 */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug.length > 0 ? slug : "organization";
}

/** Appends a numeric suffix until `candidate` is unique (bounded attempts). */
export async function uniqueSlug(
  base: string,
  exists: (slug: string) => Promise<boolean>,
): Promise<string> {
  if (!(await exists(base))) return base;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base}-${i}`;
    if (!(await exists(candidate))) return candidate;
  }
  throw new Error(`Unable to allocate a unique slug for "${base}"`);
}
