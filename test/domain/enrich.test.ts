import { describe, expect, it } from 'vitest';
import { enrichDates } from '../../src/domain/enrich.js';

describe('enrichDates', () => {
  it('adds an ISO twin without destroying the original epoch value', () => {
    const result = enrichDates({ dates: { confirmed_at: 1618512480 } });

    expect(result.dates.confirmed_at).toBe(1618512480);
    expect(result.dates['confirmed_at_iso']).toBe('2021-04-15T18:48:00.000Z');
  });

  it('does not convert 0/1 booleans', () => {
    // The API accepts 0/1 on input too; flipping only the output would create an
    // asymmetry that invites bugs.
    const result = enrichDates({ has_order_bump: 0, on_last_page: 1 });

    expect(result.has_order_bump).toBe(0);
    expect(result.on_last_page).toBe(1);
  });

  it('leaves numbers outside `dates` alone', () => {
    const result = enrichDates({ payment: { installments: { qty: 1 }, total: 1618512480 } });

    expect(result.payment.installments.qty).toBe(1);
    expect(result.payment).not.toHaveProperty('total_iso');
  });

  it('walks arrays and nested objects', () => {
    const result = enrichDates([{ dates: { ordered_at: 1618512480 } }]);
    expect(result[0]?.dates['ordered_at_iso']).toBe('2021-04-15T18:48:00.000Z');
  });

  it('ignores non-numeric date fields', () => {
    const result = enrichDates({ dates: { canceled_at: null, note: 'x' } });
    expect(result.dates).toEqual({ canceled_at: null, note: 'x' });
  });
});
