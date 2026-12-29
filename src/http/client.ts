import { MISSING_TOKEN_MESSAGE, type Config } from '../config.js';
import { buildUrl, type GuruResource } from '../domain/resources.js';
import { GuruConfigError, GuruHttpError, GuruRateLimitError } from './errors.js';
import { GuruLimiter } from './limiter.js';
import { decideRetry, isConcurrentDuplicate } from './retry.js';

export type Query = Record<string, string | number | readonly string[] | undefined>;

export interface GuruResponse<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class GuruClient {
  private readonly limiter: GuruLimiter;

  constructor(private readonly config: Config) {
    this.limiter = new GuruLimiter(config.rateLimitPerMin);
  }

  getRateLimitRemaining(): number | undefined {
    return this.limiter.getRemaining();
  }

  // These are `async` on purpose: buildUrl() rejects unsafe paths by throwing, and a
  // method declared to return a Promise must surface that as a rejection, not a
  // synchronous throw that a .catch() would miss.

  async get<T = unknown>(resource: GuruResource, path: string, query?: Query): Promise<GuruResponse<T>> {
    const url = buildUrl(resource, path, query);
    return this.limiter.read(`GET ${url}`, () => this.send<T>('GET', url));
  }

  async post<T = unknown>(resource: GuruResource, path: string, body?: unknown): Promise<GuruResponse<T>> {
    const url = buildUrl(resource, path);
    return this.limiter.mutate(() => this.send<T>('POST', url, body));
  }

  async put<T = unknown>(resource: GuruResource, path: string, body?: unknown): Promise<GuruResponse<T>> {
    const url = buildUrl(resource, path);
    return this.limiter.mutate(() => this.send<T>('PUT', url, body));
  }

  async patch<T = unknown>(resource: GuruResource, path: string, body?: unknown): Promise<GuruResponse<T>> {
    const url = buildUrl(resource, path);
    return this.limiter.mutate(() => this.send<T>('PATCH', url, body));
  }

  /**
   * DELETE with a body is required by subscriptions/{id}/coupons and blocklists/{id}.
   * The fetch spec only forbids bodies on GET/HEAD, so this is legal — but it is the
   * kind of thing runtimes get wrong, hence the dedicated test.
   */
  async del<T = unknown>(resource: GuruResource, path: string, body?: unknown): Promise<GuruResponse<T>> {
    const url = buildUrl(resource, path);
    return this.limiter.mutate(() => this.send<T>('DELETE', url, body));
  }

  private async send<T>(method: string, url: string, body?: unknown): Promise<GuruResponse<T>> {
    if (this.config.apiToken === '') throw new GuruConfigError(MISSING_TOKEN_MESSAGE);

    const startedAt = Date.now();
    let attempt = 0;

    for (;;) {
      attempt += 1;
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.apiToken}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      this.limiter.observeHeaders(response.headers);
      const parsed = await parseBody(response);

      if (response.ok) {
        return { status: response.status, headers: response.headers, body: parsed as T };
      }

      const decision = decideRetry(
        response.status,
        response.headers,
        attempt,
        Date.now() - startedAt,
        Date.now(),
      );
      if (!decision.retry) {
        throw response.status === 429
          ? new GuruRateLimitError(
              method,
              url,
              parsed,
              readRetryAfter(response.headers),
              isConcurrentDuplicate(parsed),
            )
          : new GuruHttpError(response.status, method, url, parsed);
      }
      await sleep(decision.delayMs);
    }
  }
}

function readRetryAfter(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (raw === null || raw === '') return undefined;
  const seconds = Number(raw);
  return Number.isFinite(seconds) ? seconds : undefined;
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return text; // error pages and rate-limit notices are not always JSON
  }
}
