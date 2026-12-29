import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GuruClient } from '../../src/http/client.js';
import { GuruConfigError, GuruHttpError, GuruRateLimitError } from '../../src/http/errors.js';
import { RESOURCE_BASE_URLS } from '../../src/domain/resources.js';

/**
 * These run against a real local HTTP server rather than a fetch mock.
 * The point of the DELETE-with-body test is to prove that the runtime actually puts the
 * body on the wire — a mock would happily "pass" while undici dropped it.
 */

interface Recorded {
  method: string;
  url: string;
  authorization: string | undefined;
  body: string;
}

let server: Server;
let baseUrl: string;
let recorded: Recorded[];
let handler: (req: IncomingMessage, res: ServerResponse, body: string) => void;

function clientPointedAtTestServer(): GuruClient {
  // Rewrite the transactions base URL onto the local server for the duration of the test.
  (RESOURCE_BASE_URLS as unknown as Record<string, string>)['transactions'] = `${baseUrl}/api/v2/transactions`;
  (RESOURCE_BASE_URLS as unknown as Record<string, string>)['subscriptions'] = `${baseUrl}/api/v2/subscriptions`;
  return new GuruClient({ apiToken: 'test-token', rateLimitPerMin: 300, unlockMinutes: 15 });
}

const originalBases = { ...RESOURCE_BASE_URLS };

beforeEach(async () => {
  recorded = [];
  handler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [] }));
  };
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      recorded.push({
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: req.headers.authorization,
        body,
      });
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  Object.assign(RESOURCE_BASE_URLS, originalBases);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('auth', () => {
  it('sends the bearer token', async () => {
    await clientPointedAtTestServer().get('transactions', '/');
    expect(recorded[0]?.authorization).toBe('Bearer test-token');
  });

  it('refuses to call the API when no token is configured', async () => {
    const client = new GuruClient({ apiToken: '', rateLimitPerMin: 300, unlockMinutes: 15 });
    await expect(client.get('transactions', '/')).rejects.toBeInstanceOf(GuruConfigError);
    expect(recorded).toHaveLength(0);
  });

  it('keeps the token out of error messages', async () => {
    handler = (_req, res) => {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ headers: { authorization: 'Bearer test-token' } }));
    };
    const error = await clientPointedAtTestServer().get('transactions', '/').catch((e: unknown) => e);
    expect(String(error)).not.toContain('test-token');
    expect(String(error)).toContain('[REDACTED]');
  });
});

describe('DELETE with body', () => {
  it('actually puts the body on the wire', async () => {
    // Required by subscriptions/{id}/coupons and blocklists/{id}. The fetch spec only
    // forbids bodies on GET/HEAD, but this is exactly the kind of thing runtimes break.
    await clientPointedAtTestServer().del('subscriptions', '/abc/coupons', { coupon_code: 'PROMO10' });

    expect(recorded[0]?.method).toBe('DELETE');
    expect(JSON.parse(recorded[0]?.body ?? '{}')).toEqual({ coupon_code: 'PROMO10' });
  });
});

describe('query building', () => {
  it('repeats keys for array filters', async () => {
    await clientPointedAtTestServer().get('transactions', '/', { payment_types: ['credit_card', 'pix'] });
    expect(recorded[0]?.url).toContain('payment_types=credit_card');
    expect(recorded[0]?.url).toContain('payment_types=pix');
  });

  it('omits undefined values instead of sending "undefined"', async () => {
    await clientPointedAtTestServer().get('transactions', '/', { product_id: undefined, contact_id: 'c1' });
    expect(recorded[0]?.url).not.toContain('product_id');
    expect(recorded[0]?.url).toContain('contact_id=c1');
  });

  it('rejects path traversal', async () => {
    await expect(clientPointedAtTestServer().get('transactions', '/../../etc/passwd')).rejects.toThrow(/traversal|Unsafe/);
    expect(recorded).toHaveLength(0);
  });

  it('rejects an inline query string in the path', async () => {
    await expect(clientPointedAtTestServer().get('transactions', '/?a=b')).rejects.toThrow(/Unsafe/);
  });
});

describe('retry', () => {
  it('honours Retry-After on 429 and then succeeds', async () => {
    let calls = 0;
    handler = (_req, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(429, { 'retry-after': '0', 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'Too Many Attempts' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'ok' }] }));
    };

    const response = await clientPointedAtTestServer().get('transactions', '/');
    expect(calls).toBe(2);
    expect(response.status).toBe(200);
  });

  it('never retries a 4xx — retrying a 401 would just hide the real problem', async () => {
    let calls = 0;
    handler = (_req, res) => {
      calls += 1;
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Unauthenticated' }));
    };

    const error = await clientPointedAtTestServer().get('transactions', '/').catch((e: unknown) => e);
    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(GuruHttpError);
    expect((error as GuruHttpError).status).toBe(401);
  });

  it('gives up after the attempt budget and reports a rate-limit error', async () => {
    handler = (_req, res) => {
      res.writeHead(429, { 'retry-after': '0', 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Too Many Attempts' }));
    };

    const error = await clientPointedAtTestServer().get('transactions', '/').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GuruRateLimitError);
    expect((error as GuruRateLimitError).status).toBe(429);
  });

  it('flags the "identical concurrent request" 429 as a distinct condition', async () => {
    handler = (_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'Identical concurrent request avoided' }));
    };

    const error = (await clientPointedAtTestServer()
      .get('transactions', '/')
      .catch((e: unknown) => e)) as GuruRateLimitError;
    expect(error.isConcurrentDuplicate).toBe(true);
  });
});

describe('concurrency', () => {
  it('collapses identical concurrent GETs into one request', async () => {
    const client = clientPointedAtTestServer();
    const [a, b] = await Promise.all([client.get('transactions', '/'), client.get('transactions', '/')]);

    expect(recorded).toHaveLength(1);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it('does NOT collapse identical concurrent mutations', async () => {
    // Two refunds in flight are two intents. Deduplicating them would silently lose one.
    const client = clientPointedAtTestServer();
    await Promise.all([
      client.post('transactions', '/t1/refund', { comment: 'x' }),
      client.post('transactions', '/t1/refund', { comment: 'x' }),
    ]);

    expect(recorded).toHaveLength(2);
  });
});
