import { describe, expect, it } from 'vitest';
import { summarizeRevenue } from '../../src/domain/money.js';

const tx = (currency: string, total: number, extra: Record<string, unknown> = {}) => ({
  status: 'approved',
  payment: { currency, total, net: total * 0.9, gross: total, method: 'credit_card', ...extra },
  product: { name: 'Mentoria' },
});

describe('summarizeRevenue', () => {
  it('groups totals per currency', () => {
    const summary = summarizeRevenue([tx('BRL', 100), tx('BRL', 50), tx('USD', 20)]);

    expect(summary.totals_by_currency['BRL']?.sum_total).toBe(150);
    expect(summary.totals_by_currency['USD']?.sum_total).toBe(20);
    expect(summary.transactions_counted).toBe(3);
  });

  it('never exposes a scalar total across currencies', () => {
    const summary = summarizeRevenue([tx('BRL', 100), tx('USD', 20)]);

    // The wrong answer (120) must be unrepresentable, not merely discouraged.
    expect(summary).not.toHaveProperty('sum_total');
    expect(summary).not.toHaveProperty('total');
    expect(Object.keys(summary.totals_by_currency).sort()).toEqual(['BRL', 'USD']);
  });

  it('warns when more than one currency is present', () => {
    const summary = summarizeRevenue([tx('BRL', 100), tx('USD', 20)]);
    expect(summary.warnings.join(' ')).toMatch(/multiple currencies/i);
  });

  it('warns when presentment_currency differs from currency', () => {
    const summary = summarizeRevenue([tx('BRL', 100, { presentment_currency: 'USD' })]);
    expect(summary.warnings.join(' ')).toMatch(/presentment_currency/i);
  });

  it('does not warn for a single consistent currency', () => {
    const summary = summarizeRevenue([tx('BRL', 100), tx('BRL', 50)]);
    expect(summary.warnings).toEqual([]);
  });

  it('buckets unknown currency instead of dropping the money', () => {
    const summary = summarizeRevenue([{ status: 'approved', payment: { total: 10 } }]);
    expect(summary.totals_by_currency['UNKNOWN']?.sum_total).toBe(10);
    expect(summary.warnings.join(' ')).toMatch(/UNKNOWN/);
  });

  it('breaks down by status, method and product', () => {
    const summary = summarizeRevenue([
      tx('BRL', 100),
      { ...tx('BRL', 30), status: 'refunded' },
    ]);
    const brl = summary.totals_by_currency['BRL'];
    expect(brl?.by_status).toEqual({ approved: 1, refunded: 1 });
    expect(brl?.by_payment_method).toEqual({ credit_card: 2 });
    expect(brl?.by_product['Mentoria']).toEqual({ count: 2, sum_total: 130 });
  });
});
