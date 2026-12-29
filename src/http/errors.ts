/** Header names that must never appear in logs, errors or tool output. */
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie']);

/**
 * Strips credentials from anything about to be serialized. The bearer token would
 * otherwise reach tool output or stderr through an error dump.
 */
export function redact<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redact) as unknown as T;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_HEADERS.has(key.toLowerCase())
      ? '[REDACTED]'
      : redact(val as unknown);
  }
  return out as T;
}

export class GuruHttpError extends Error {
  constructor(
    readonly status: number,
    readonly method: string,
    readonly url: string,
    readonly body: unknown,
  ) {
    super(`Guru API ${status} on ${method} ${url}: ${JSON.stringify(redact(body)).slice(0, 500)}`);
    this.name = 'GuruHttpError';
  }
}

export class GuruRateLimitError extends GuruHttpError {
  constructor(
    method: string,
    url: string,
    body: unknown,
    /** Seconds until the limit resets, when the API told us. */
    readonly retryAfterSeconds: number | undefined,
    /** True for the "Identical concurrent request avoided" variant, which is not a quota problem. */
    readonly isConcurrentDuplicate: boolean,
  ) {
    super(429, method, url, body);
    this.name = 'GuruRateLimitError';
  }
}

export class GuruConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuruConfigError';
  }
}
