/**
 * Standardized server-side pagination, search, and allowlisted sorting helper.
 * Prevents SQL injection on dynamic ORDER BY clauses via strict column lookup.
 */
export interface ParsedListQuery {
  page: number;
  limit: number;
  offset: number;
  search: string;
  searchPattern: string | null;
  sortColumn: string;
  sortDir: 'ASC' | 'DESC';
}

export function parseListQuery(
  rawQuery: Record<string, unknown>,
  allowedSortMap: Record<string, string>,
  defaultSortKey: string,
  defaultDir: 'ASC' | 'DESC' = 'DESC'
): ParsedListQuery {
  const pageNum = Number(rawQuery.page);
  const limitNum = Number(rawQuery.limit);

  const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.floor(pageNum) : 1;
  const limit =
    Number.isFinite(limitNum) && limitNum >= 1 && limitNum <= 100
      ? Math.floor(limitNum)
      : 20;
  const offset = (page - 1) * limit;

  const search = typeof rawQuery.q === 'string'
    ? rawQuery.q.trim().slice(0, 120)
    : typeof rawQuery.search === 'string'
      ? rawQuery.search.trim().slice(0, 120)
      : '';
  const searchPattern = search ? `%${search}%` : null;

  const requestedSort = typeof rawQuery.sortBy === 'string' ? rawQuery.sortBy.trim() : '';
  const sortColumn =
    (requestedSort && allowedSortMap[requestedSort]) ||
    allowedSortMap[defaultSortKey] ||
    'created_at';

  const rawDir = typeof rawQuery.sortDir === 'string' ? rawQuery.sortDir.trim().toUpperCase() : '';
  const sortDir: 'ASC' | 'DESC' =
    rawDir === 'ASC' || rawDir === 'DESC' ? rawDir : defaultDir;

  return { page, limit, offset, search, searchPattern, sortColumn, sortDir };
}

export function buildPaginationMeta(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
