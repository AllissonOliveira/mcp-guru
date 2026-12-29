import { describe, expect, it } from 'vitest';
import {
  checkWindow,
  daysBetween,
  MAX_ACTIVITIES_WINDOW_DAYS,
  MAX_SEARCH_WINDOW_DAYS,
  unixToIso,
} from '../../src/domain/dates.js';

describe('checkWindow', () => {
  it('accepts exactly the 180-day limit', () => {
    expect(checkWindow('2026-01-01', '2026-06-30', MAX_SEARCH_WINDOW_DAYS).ok).toBe(true);
    expect(daysBetween('2026-01-01', '2026-06-30')).toBe(180);
  });

  it('rejects 181 days', () => {
    const result = checkWindow('2026-01-01', '2026-07-01', MAX_SEARCH_WINDOW_DAYS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/181 days/);
  });

  it('points to the contact_id escape hatch when rejecting', () => {
    // The 180-day wall is the most common failure; the message must teach the way around it.
    const result = checkWindow('2020-01-01', '2026-01-01', MAX_SEARCH_WINDOW_DAYS);
    expect(result.reason).toMatch(/contact_id/);
  });

  it('allows 365 days for activities', () => {
    expect(checkWindow('2026-01-01', '2026-12-31', MAX_ACTIVITIES_WINDOW_DAYS).ok).toBe(true);
    expect(checkWindow('2026-01-01', '2026-12-31', MAX_SEARCH_WINDOW_DAYS).ok).toBe(false);
  });

  it('rejects an inverted range', () => {
    const result = checkWindow('2026-06-30', '2026-01-01', MAX_SEARCH_WINDOW_DAYS);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/after/);
  });
});

describe('unixToIso', () => {
  it('converts a real Guru timestamp', () => {
    expect(unixToIso(1618512480)).toBe('2021-04-15T18:48:00.000Z');
  });

  it('returns undefined for junk instead of inventing a date', () => {
    expect(unixToIso(0)).toBeUndefined();
    expect(unixToIso(-1)).toBeUndefined();
    expect(unixToIso(Number.NaN)).toBeUndefined();
  });
});
