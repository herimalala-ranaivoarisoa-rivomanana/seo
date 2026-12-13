import type { CursorPage, CursorPagination } from "@seo/types";

/**
 * Cursor pagination helpers (ADR-008). Services fetch `limit + 1` rows
 * ordered by `(createdAt, id)` with `cursor: { id }` + `skip: 1`, then trim
 * the lookahead row here to compute `hasNext`/`nextCursor` in one place.
 */
export function paginateRows<T extends { id: string }>(
  rows: T[],
  pagination: CursorPagination,
): CursorPage<T> {
  const { limit, direction } = pagination;
  const hasMore = rows.length > limit;
  const items = direction === "forward" ? rows.slice(0, limit) : rows.slice(0, limit).reverse();
  const first = items[0];
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: direction === "forward" && hasMore && last ? last.id : null,
    prevCursor: direction === "backward" && hasMore && first ? first.id : null,
    hasNext: direction === "forward" ? hasMore : Boolean(pagination.cursor),
    hasPrevious: direction === "backward" ? hasMore : Boolean(pagination.cursor),
  };
}

/**
 * Prisma `take`/`skip`/`cursor` fragment for the requested page.
 * Orders by `(createdAt, id)` — models without `createdAt` (e.g.
 * `CrawlResult.crawledAt`) build equivalent args inline at the call site.
 */
export function cursorArgs(pagination: CursorPagination): {
  take: number;
  skip: number;
  cursor?: { id: string };
  orderBy: [{ createdAt: "asc" | "desc" }, { id: "asc" | "desc" }];
} {
  const direction = pagination.direction === "forward" ? "asc" : "desc";
  return {
    take: pagination.limit + 1,
    skip: pagination.cursor ? 1 : 0,
    ...(pagination.cursor ? { cursor: { id: pagination.cursor } } : {}),
    orderBy: [{ createdAt: direction }, { id: direction }],
  };
}
