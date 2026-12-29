import pThrottle from 'p-throttle';

/**
 * Guards the account's 360 req/min budget and the API's rejection of identical
 * concurrent requests.
 *
 * Three distinct jobs, deliberately not merged:
 *  - throttle: stay under the per-account quota (shared with the dashboard/webhooks).
 *  - GET dedup: collapse identical in-flight reads into one fetch. Safe: same answer.
 *  - mutation mutex: serialize writes. NOT dedup — two identical refunds in flight are
 *    two intents, and silently collapsing them into one would lose money quietly.
 */
export class GuruLimiter {
  private readonly throttled: <T>(fn: () => Promise<T>) => Promise<T>;
  private readonly inFlightReads = new Map<string, Promise<unknown>>();
  private mutationChain: Promise<unknown> = Promise.resolve();

  /** Last seen value of X-RateLimit-Remaining, for diagnostics and reactive slowdown. */
  private remaining: number | undefined;

  constructor(perMinute: number) {
    const throttle = pThrottle({ limit: perMinute, interval: 60_000 });
    const run = throttle(<T>(fn: () => Promise<T>) => fn());
    this.throttled = (fn) => run(fn) as never;
  }

  observeHeaders(headers: Headers): void {
    const raw = headers.get('x-ratelimit-remaining');
    if (raw !== null && raw !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) this.remaining = parsed;
    }
  }

  getRemaining(): number | undefined {
    return this.remaining;
  }

  /**
   * Runs a read, collapsing identical concurrent calls. `key` must identify the full
   * request (method + url), otherwise different reads would share a response.
   */
  async read<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlightReads.get(key);
    if (existing !== undefined) return existing as Promise<T>;

    const promise = this.throttled(fn).finally(() => {
      this.inFlightReads.delete(key);
    });
    this.inFlightReads.set(key, promise);
    return promise;
  }

  /** Runs a mutation, serialized against every other mutation. Never deduplicated. */
  async mutate<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.mutationChain.then(
      () => this.throttled(fn),
      () => this.throttled(fn), // a previous mutation failing must not block this one
    );
    // Keep the chain alive regardless of outcome; swallow here only to avoid an
    // unhandled rejection on the chain itself. The caller still sees the real result.
    this.mutationChain = result.catch(() => undefined);
    return result;
  }
}
