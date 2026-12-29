/**
 * Each Guru resource is published as its own OpenAPI document with its own server URL,
 * so there is no single base path — paths in the specs are relative to these.
 * Verified against the `servers:` block of every downloaded spec.
 */
export const RESOURCE_BASE_URLS = {
  transactions: 'https://digitalmanager.guru/api/v2/transactions',
  subscriptions: 'https://digitalmanager.guru/api/v2/subscriptions',
  products: 'https://digitalmanager.guru/api/v2/products',
  contacts: 'https://digitalmanager.guru/api/v2/contacts',
  coupons: 'https://digitalmanager.guru/api/v2/coupons',
  blocklists: 'https://digitalmanager.guru/api/v2/blocklists',
  users: 'https://digitalmanager.guru/api/v2/users',
  webhooks: 'https://digitalmanager.guru/api/v2/webhooks',
  affiliations: 'https://digitalmanager.guru/api/v2/affiliations',
  trackings: 'https://digitalmanager.guru/api/v2/trackings',
} as const;

export type GuruResource = keyof typeof RESOURCE_BASE_URLS;

export const GURU_RESOURCES = Object.keys(RESOURCE_BASE_URLS) as [GuruResource, ...GuruResource[]];

/**
 * Rejects anything that could escape the resource base: absolute URLs, schemes,
 * traversal, or an inline query string (query belongs in its own parameter).
 */
const SAFE_PATH = /^\/[A-Za-z0-9\-_/{}.]*$/;

export function assertSafePath(path: string): void {
  if (!SAFE_PATH.test(path)) {
    throw new Error(
      `Unsafe path ${JSON.stringify(path)}: must start with "/" and contain only ` +
        '[A-Za-z0-9-_/{}.] — no query string, no scheme, no host.',
    );
  }
  if (path.includes('..')) {
    throw new Error(`Unsafe path ${JSON.stringify(path)}: path traversal is not allowed.`);
  }
}

export function buildUrl(
  resource: GuruResource,
  path: string,
  query?: Record<string, string | number | readonly string[] | undefined>,
): string {
  assertSafePath(path);
  const base = RESOURCE_BASE_URLS[resource];
  // path is "/" for collection roots; avoid the trailing slash the specs do not use.
  const url = new URL(base + (path === '/' ? '' : path));

  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      // The API takes repeated keys for multi-value filters (?payment_types=a&payment_types=b).
      for (const item of value) url.searchParams.append(key, String(item));
    } else {
      url.searchParams.append(key, String(value));
    }
  }
  return url.toString();
}
