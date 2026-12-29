/**
 * Currency-aware aggregation.
 *
 * The most likely way this server reports a wrong number is by summing `payment.total`
 * across BRL and USD and presenting the result confidently. So the return type has no
 * scalar total: totals only exist per currency. Cross-currency addition is not guarded
 * against here — it is unrepresentable.
 *
 * No FX conversion: it would need a rate for the transaction date, and inventing one is
 * worse than not offering the number.
 */

export interface CurrencyTotals {
  currency: string;
  count: number;
  sum_total: number;
  sum_net: number;
  sum_gross: number;
  sum_discount: number;
  by_status: Record<string, number>;
  by_payment_method: Record<string, number>;
  by_product: Record<string, { count: number; sum_total: number }>;
}

export interface RevenueSummary {
  /** Keyed by currency code. There is intentionally no aggregate across keys. */
  totals_by_currency: Record<string, CurrencyTotals>;
  transactions_counted: number;
  warnings: string[];
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback;
}

function emptyTotals(currency: string): CurrencyTotals {
  return {
    currency,
    count: 0,
    sum_total: 0,
    sum_net: 0,
    sum_gross: 0,
    sum_discount: 0,
    by_status: {},
    by_payment_method: {},
    by_product: {},
  };
}

function bump(bucket: Record<string, number>, key: string): void {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

export function summarizeRevenue(transactions: readonly unknown[]): RevenueSummary {
  const totals: Record<string, CurrencyTotals> = {};
  const warnings: string[] = [];
  let presentmentMismatches = 0;
  let missingCurrency = 0;

  for (const raw of transactions) {
    if (raw === null || typeof raw !== 'object') continue;
    const tx = raw as Record<string, unknown>;
    const payment = (tx['payment'] ?? {}) as Record<string, unknown>;
    const product = (tx['product'] ?? {}) as Record<string, unknown>;

    const currency = str(payment['currency'], 'UNKNOWN');
    if (currency === 'UNKNOWN') missingCurrency += 1;

    const presentment = payment['presentment_currency'];
    if (typeof presentment === 'string' && presentment !== '' && presentment !== currency) {
      presentmentMismatches += 1;
    }

    const bucket = (totals[currency] ??= emptyTotals(currency));
    bucket.count += 1;
    bucket.sum_total += num(payment['total']);
    bucket.sum_net += num(payment['net']);
    bucket.sum_gross += num(payment['gross']);
    bucket.sum_discount += num(payment['discount_value']);

    bump(bucket.by_status, str(tx['status'], 'unknown'));
    bump(bucket.by_payment_method, str(payment['method'], 'unknown'));

    const productName = str(product['name'], 'unknown');
    const productBucket = (bucket.by_product[productName] ??= { count: 0, sum_total: 0 });
    productBucket.count += 1;
    productBucket.sum_total += num(payment['total']);
  }

  const currencies = Object.keys(totals);
  if (currencies.length > 1) {
    warnings.push(
      `Multiple currencies present (${currencies.join(', ')}). Totals are reported per currency and MUST NOT be added together — no FX conversion was applied.`,
    );
  }
  if (presentmentMismatches > 0) {
    warnings.push(
      `${presentmentMismatches} transaction(s) have presentment_currency different from currency. The buyer was charged in a different currency than the one settled; interpret totals accordingly.`,
    );
  }
  if (missingCurrency > 0) {
    warnings.push(`${missingCurrency} transaction(s) had no payment.currency and were grouped under "UNKNOWN".`);
  }

  return {
    totals_by_currency: totals,
    transactions_counted: transactions.length,
    warnings,
  };
}
