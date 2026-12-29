import { GuruRateLimitError } from './errors.js';

/** Never wait longer than this for a single attempt — a hung server blocks the whole client. */
const MAX_SINGLE_WAIT_MS = 30_000;
/** Nor longer than this across all attempts. Past it, failing with a clear message beats hanging. */
const MAX_TOTAL_WAIT_MS = 60_000;
const MAX_ATTEMPTS = 3;

export interface RetryDecision {
  retry: boolean;
  delayMs: number;
  reason: string;
}

/**
 * Reads the API's own backoff instructions, in order of trustworthiness:
 * Retry-After (explicit) -> X-RateLimit-Reset (unix ts) -> exponential backoff.
 */
export function delayFromHeaders(
  headers: Headers | undefined,
  attempt: number,
  now: number,
): { delayMs: number; reason: string } {
  const retryAfter = headers?.get('retry-after');
  if (retryAfter !== null && retryAfter !== undefined && retryAfter !== '') {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return { delayMs: Math.min(seconds * 1000, MAX_SINGLE_WAIT_MS), reason: 'Retry-After' };
    }
  }

  const reset = headers?.get('x-ratelimit-reset');
  if (reset !== null && reset !== undefined && reset !== '') {
    const resetUnix = Number(reset);
    if (Number.isFinite(resetUnix)) {
      const deltaMs = resetUnix * 1000 - now;
      if (deltaMs > 0) {
        return { delayMs: Math.min(deltaMs, MAX_SINGLE_WAIT_MS), reason: 'X-RateLimit-Reset' };
      }
    }
  }

  // Full jitter: without it, concurrent retries resynchronize and hit the limit together.
  const base = Math.min(2 ** attempt * 1000, MAX_SINGLE_WAIT_MS);
  return { delayMs: Math.random() * base, reason: 'exponential-backoff' };
}

/**
 * Retries only what retrying can fix: 429 and 5xx. A 4xx is a real answer —
 * retrying a 401 or 422 just hides the bug behind three identical failures.
 */
export function decideRetry(
  status: number,
  headers: Headers | undefined,
  attempt: number,
  elapsedMs: number,
  now: number,
): RetryDecision {
  if (attempt >= MAX_ATTEMPTS) {
    return { retry: false, delayMs: 0, reason: `giving up after ${MAX_ATTEMPTS} attempts` };
  }
  if (status !== 429 && status < 500) {
    return { retry: false, delayMs: 0, reason: `status ${status} is not retryable` };
  }

  const { delayMs, reason } = delayFromHeaders(headers, attempt, now);
  if (elapsedMs + delayMs > MAX_TOTAL_WAIT_MS) {
    return { retry: false, delayMs: 0, reason: 'total wait budget exhausted' };
  }
  return { retry: true, delayMs, reason };
}

export function isConcurrentDuplicate(body: unknown): boolean {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return /identical concurrent request/i.test(text);
}

export { MAX_ATTEMPTS, MAX_SINGLE_WAIT_MS, MAX_TOTAL_WAIT_MS };
export type { GuruRateLimitError };
