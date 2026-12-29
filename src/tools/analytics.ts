import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { checkWindow, DateOnly, MAX_SEARCH_WINDOW_DAYS } from '../domain/dates.js';
import { summarizeRevenue } from '../domain/money.js';
import { paginate } from '../http/paginate.js';
import { fail, ok, toToolError } from './_shared.js';

/**
 * Aggregates revenue over a window, grouped by currency.
 *
 * This exists because the likeliest failure mode of this whole server is summing
 * payment.total across currencies and reporting a confidently wrong number. Here the
 * aggregation is delegated to money.ts, whose return type has no scalar total — so the
 * wrong answer is unrepresentable rather than merely discouraged.
 */
export function registerAnalyticsTools(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_revenue_summary',
    {
      title: 'Summarize Guru revenue over a window (grouped by currency)',
      description:
        'Aggregates transactions into totals per currency, with breakdowns by status, payment method ' +
        'and product. Never sums across currencies and applies no FX conversion — totals are reported ' +
        'per currency and must not be added together. Max window 180 days.',
      inputSchema: {
        date_field: z.enum(['ordered_at', 'confirmed_at', 'cancelled_at']).default('confirmed_at')
          .describe('confirmed_at reflects approved revenue; ordered_at reflects attempted sales.'),
        date_ini: DateOnly,
        date_end: DateOnly.describe('Max 180 days from date_ini.'),
        product_id: z.string().optional(),
        transaction_status: z.array(z.string()).optional()
          .describe('Free-form. Omit to include every status and read the by_status breakdown.'),
        max_pages: z.number().int().min(1).max(20).default(20)
          .describe('Higher default than list tools: this aggregates instead of dumping rows.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ date_field, date_ini, date_end, product_id, transaction_status, max_pages }) => {
      try {
        const window = checkWindow(date_ini, date_end, MAX_SEARCH_WINDOW_DAYS);
        if (!window.ok) return fail(window.reason ?? 'Invalid date window');

        const result = await paginate(
          client,
          'transactions',
          '/',
          {
            [`${date_field}_ini`]: date_ini,
            [`${date_field}_end`]: date_end,
            product_id,
            transaction_status,
          },
          max_pages,
        );

        const summary = summarizeRevenue(result.data);
        if (result.truncated) {
          summary.warnings.push(
            `INCOMPLETE: stopped at ${result.pages_fetched} pages and more transactions exist. ` +
              'These totals cover only part of the window — do not present them as the period total. ' +
              'Narrow the window or raise max_pages.',
          );
        }
        return ok({
          window: { date_field, date_ini, date_end },
          ...summary,
          total_rows_reported_by_api: result.total_rows,
          pages_fetched: result.pages_fetched,
          truncated: result.truncated,
        });
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
