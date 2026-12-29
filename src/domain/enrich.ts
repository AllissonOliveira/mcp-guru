import { unixToIso } from './dates.js';

/**
 * Adds `<field>_iso` next to every unix timestamp under a `dates` object.
 *
 * Strictly additive, and deliberately narrow:
 *  - only inside `dates` — no "looks like a timestamp" heuristic, which would mangle
 *    unrelated numbers.
 *  - originals always survive.
 *
 * Booleans are NOT converted. The API returns 0/1 and also *accepts* 0/1 on input
 * (cancel_at_cycle_end is enum:[0,1]); flipping only the output side would create an
 * asymmetry that invites bugs. And not every 0/1 number is a boolean —
 * `installments.qty: 1` and `has_more_pages: 1` are counts.
 */
export function enrichDates<T>(value: T): T {
  if (Array.isArray(value)) return value.map(enrichDates) as unknown as T;
  if (value === null || typeof value !== 'object') return value;

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'dates' && val !== null && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = withIsoTwins(val as Record<string, unknown>);
    } else {
      out[key] = enrichDates(val as unknown);
    }
  }
  return out as T;
}

function withIsoTwins(dates: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(dates)) {
    out[key] = val;
    if (typeof val === 'number') {
      const iso = unixToIso(val);
      if (iso !== undefined) out[`${key}_iso`] = iso;
    }
  }
  return out;
}
