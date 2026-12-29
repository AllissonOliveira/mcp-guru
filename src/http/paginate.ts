import { z } from 'zod';
import type { GuruClient, Query } from './client.js';
import type { GuruResource } from '../domain/resources.js';

/**
 * The Guru envelope is flat — pagination fields sit next to `data`, not under `meta`.
 * passthrough() is deliberate: if the API grows a field, it should reach the caller
 * instead of being silently stripped by Zod.
 */
export const EnvelopeSchema = z
  .object({
    data: z.array(z.unknown()).default([]),
    has_more_pages: z.number().optional(),
    next_cursor: z.string().nullable().optional(),
    previous_cursor: z.string().nullable().optional(),
    on_first_page: z.number().optional(),
    on_last_page: z.number().optional(),
    per_page: z.number().optional(),
    /** Only present on the first page — must be captured there and carried forward. */
    total_rows: z.number().optional(),
  })
  .passthrough();

export type Envelope = z.infer<typeof EnvelopeSchema>;

export interface PaginatedResult {
  data: unknown[];
  /** From page 1 only; undefined if the API did not report it. */
  total_rows: number | undefined;
  pages_fetched: number;
  /** True when we stopped at max_pages while the API still had more. */
  truncated: boolean;
  /** Present when truncated, so the caller can resume instead of restarting. */
  next_cursor: string | undefined;
}

export const DEFAULT_MAX_PAGES = 3;
export const HARD_MAX_PAGES = 20;

/**
 * Walks the cursor chain up to `maxPages`.
 *
 * Auto-paginating without a ceiling would blow up the context on a wide window;
 * exposing only the cursor would cost a round-trip per page. So: bounded auto-pagination
 * that always reports `truncated`, because silently returning page 1 of 40 reads as
 * "this window had 50 sales" and that is a wrong answer, not a partial one.
 */
export async function paginate(
  client: GuruClient,
  resource: GuruResource,
  path: string,
  query: Query,
  maxPages: number = DEFAULT_MAX_PAGES,
): Promise<PaginatedResult> {
  const limit = Math.min(Math.max(maxPages, 1), HARD_MAX_PAGES);
  const data: unknown[] = [];
  let cursor = typeof query['cursor'] === 'string' ? query['cursor'] : undefined;
  let totalRows: number | undefined;
  let pages = 0;

  for (;;) {
    const response = await client.get(resource, path, { ...query, cursor });
    const envelope = EnvelopeSchema.parse(response.body);
    pages += 1;
    data.push(...envelope.data);

    if (pages === 1 && envelope.total_rows !== undefined) totalRows = envelope.total_rows;

    const hasMore = envelope.has_more_pages === 1;
    const nextCursor = envelope.next_cursor ?? undefined;

    if (!hasMore || nextCursor === undefined || nextCursor === '') {
      return { data, total_rows: totalRows, pages_fetched: pages, truncated: false, next_cursor: undefined };
    }
    if (pages >= limit) {
      return { data, total_rows: totalRows, pages_fetched: pages, truncated: true, next_cursor: nextCursor };
    }
    cursor = nextCursor;
  }
}
