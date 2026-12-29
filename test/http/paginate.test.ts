import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GuruClient } from '../../src/http/client.js';
import { RESOURCE_BASE_URLS } from '../../src/domain/resources.js';
import { EnvelopeSchema, paginate } from '../../src/http/paginate.js';

let server: Server;
let requests: string[];
const originalBases = { ...RESOURCE_BASE_URLS };

/** Three pages; total_rows appears only on the first, exactly as the Guru API behaves. */
const PAGES: Record<string, unknown> = {
  start: { data: [{ id: 1 }], has_more_pages: 1, next_cursor: 'c2', on_first_page: 1, on_last_page: 0, per_page: 50, total_rows: 3 },
  c2: { data: [{ id: 2 }], has_more_pages: 1, next_cursor: 'c3', on_first_page: 0, on_last_page: 0, per_page: 50 },
  c3: { data: [{ id: 3 }], has_more_pages: 0, next_cursor: null, on_first_page: 0, on_last_page: 1, per_page: 50 },
};

beforeEach(async () => {
  requests = [];
  server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const cursor = new URL(req.url ?? '', 'http://x').searchParams.get('cursor') ?? 'start';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(PAGES[cursor] ?? { data: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  (RESOURCE_BASE_URLS as unknown as Record<string, string>)['transactions'] = `http://127.0.0.1:${port}/api/v2/transactions`;
});

afterEach(async () => {
  Object.assign(RESOURCE_BASE_URLS, originalBases);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const client = (): GuruClient => new GuruClient({ apiToken: 't', rateLimitPerMin: 300, unlockMinutes: 15 });

describe('paginate', () => {
  it('walks the cursor chain to the end', async () => {
    const result = await paginate(client(), 'transactions', '/', {}, 10);

    expect(result.data).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(result.pages_fetched).toBe(3);
    expect(result.truncated).toBe(false);
    expect(result.next_cursor).toBeUndefined();
  });

  it('carries total_rows forward from page 1', async () => {
    // total_rows only exists on the first page; a naive implementation would end up
    // reporting the last page's value (undefined) as the total.
    const result = await paginate(client(), 'transactions', '/', {}, 10);
    expect(result.total_rows).toBe(3);
  });

  it('stops at max_pages and says so instead of pretending to be complete', async () => {
    const result = await paginate(client(), 'transactions', '/', {}, 2);

    expect(result.pages_fetched).toBe(2);
    expect(result.data).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(result.next_cursor).toBe('c3');
    expect(result.total_rows).toBe(3); // still knows the real total
  });

  it('clamps max_pages to the hard ceiling', async () => {
    const result = await paginate(client(), 'transactions', '/', {}, 9999);
    expect(result.pages_fetched).toBe(3);
  });

  it('resumes from a caller-supplied cursor', async () => {
    const result = await paginate(client(), 'transactions', '/', { cursor: 'c3' }, 10);
    expect(result.data).toEqual([{ id: 3 }]);
    expect(result.pages_fetched).toBe(1);
  });
});

describe('EnvelopeSchema', () => {
  it('keeps unknown fields instead of stripping them', () => {
    // passthrough is deliberate: a new API field should reach the caller, not vanish.
    const parsed = EnvelopeSchema.parse({ data: [], some_new_field: 'x' });
    expect(parsed['some_new_field']).toBe('x');
  });

  it('tolerates a missing data array', () => {
    expect(EnvelopeSchema.parse({}).data).toEqual([]);
  });

  it('accepts a null next_cursor', () => {
    expect(EnvelopeSchema.parse({ data: [], next_cursor: null }).next_cursor).toBeNull();
  });
});
