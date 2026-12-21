/**
 * Shared types for import pages.
 */

export interface PaginatedResponse<T> {
  results: T[];
  count?: number;
}

export interface ImportResults {
  processed: number;
  created: number;
  updated: number;
  failed: number;
  skipped: number;
  failures: {
    rowIndex: number;
    title?: string;
    name?: string;
    reason: string;
  }[];
}

/**
 * Shared utility functions for import pages.
 */

export const normalize = (value: string) => value.trim().toLowerCase();

export const csvEscape = (value: string) => `"${value.replace(/"/g, '""')}"`;

/**
 * Remove trailing ".0" suffixes from medical codes (e.g. LOINC codes).
 * "1975.0-2" → "1975-2"
 */
export const formatCode = (code: string | undefined) =>
  code && code.includes(".0") ? code.replace(".0", "") : code;

/**
 * Fetch all items from a paginated API endpoint.
 * Returns all results collected across pages.
 *
 * @param apiRoute - The API route definition (must return PaginatedResponse)
 * @param options - Path params and optional base query params
 * @param pageSize - Number of items per page (default: 200)
 */
export async function batchFetchAll<T>(
  apiRoute: unknown,
  options?: {
    pathParams?: Record<string, string>;
    queryParams?: Record<string, unknown>;
  },
  pageSize = 200,
): Promise<T[]> {
  // Import request lazily to avoid circular deps
  const { request } = await import("@/apis/request");

  const page = (offset: number) =>
    (request as Function)(apiRoute, {
      ...options,
      queryParams: { ...options?.queryParams, limit: pageSize, offset },
    }) as Promise<{ count: number; results: T[] }>;

  const first = await page(0);
  const allResults = [...first.results];
  // The first page gives the total, so the rest are fetched a few at a time
  for (let i = pageSize; i < first.count; i += pageSize * 5) {
    const offsets: number[] = [];
    for (let o = i; o < Math.min(i + pageSize * 5, first.count); o += pageSize)
      offsets.push(o);
    for (const { results } of await Promise.all(offsets.map(page)))
      allResults.push(...results);
  }
  return allResults;
}
