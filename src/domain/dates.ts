import { z } from 'zod';

/** Search endpoints reject windows wider than this. Verified in the transactions/subscriptions specs. */
export const MAX_SEARCH_WINDOW_DAYS = 180;
/** Activities endpoints allow a wider window than search. Confusing the two yields an opaque 4xx. */
export const MAX_ACTIVITIES_WINDOW_DAYS = 365;

const DAY_MS = 86_400_000;

export const DateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Not a real calendar date');

export function daysBetween(startIso: string, endIso: string): number {
  const start = Date.parse(`${startIso}T00:00:00Z`);
  const end = Date.parse(`${endIso}T00:00:00Z`);
  return Math.round((end - start) / DAY_MS);
}

export interface WindowCheck {
  ok: boolean;
  reason?: string;
}

export function checkWindow(startIso: string, endIso: string, maxDays: number): WindowCheck {
  const span = daysBetween(startIso, endIso);
  if (span < 0) return { ok: false, reason: `date_ini (${startIso}) is after date_end (${endIso})` };
  if (span > maxDays) {
    return {
      ok: false,
      reason: `Window is ${span} days; the Guru API allows at most ${maxDays}. Narrow the range, or filter by contact_id / invoice_id / subscription_id — those lift the date requirement entirely.`,
    };
  }
  return { ok: true };
}

/**
 * Adds an ISO twin next to a unix timestamp without touching the original.
 * Additive on purpose: replacing the epoch value would destroy information for the sake
 * of my convenience, and the API's own inputs still speak epoch.
 */
export function unixToIso(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
