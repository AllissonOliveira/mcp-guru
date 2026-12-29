import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { checkWindow, DateOnly, MAX_ACTIVITIES_WINDOW_DAYS, MAX_SEARCH_WINDOW_DAYS } from '../domain/dates.js';
import { enrichDates } from '../domain/enrich.js';
import { paginate } from '../http/paginate.js';
import { BOOLEAN_NOTE, CursorInput, fail, ok, toToolError } from './_shared.js';

/**
 * A transaction is addressable two ways: by Guru's internal id, or by the
 * (marketplace name, marketplace id) pair. Both expose the same 9 endpoints.
 */
export const TransactionTarget = z.union([
  z.object({ by: z.literal('id'), id: z.string().min(1) }),
  z.object({
    by: z.literal('marketplace'),
    marketplace_name: z.string().min(1),
    marketplace_id: z.string().min(1),
  }),
]);

export type TransactionTargetInput = z.infer<typeof TransactionTarget>;

/** Builds the path prefix for whichever addressing scheme was used. */
export function targetPath(target: TransactionTargetInput): string {
  return target.by === 'id'
    ? `/${encodeURIComponent(target.id)}`
    : `/${encodeURIComponent(target.marketplace_name)}/${encodeURIComponent(target.marketplace_id)}`;
}

export function describeTarget(target: TransactionTargetInput): string {
  return target.by === 'id' ? target.id : `${target.marketplace_name}/${target.marketplace_id}`;
}

/** Filters that make the date window optional — the only way to query beyond 180 days. */
const DATE_EXEMPT_FILTERS = ['contact_id', 'invoice_id', 'subscription_id'] as const;

export function registerTransactionTools(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_list_transactions',
    {
      title: 'Search Guru transactions (sales)',
      description:
        'Searches transactions. Requires a date window (max 180 days) UNLESS you filter by ' +
        'contact_id, invoice_id or subscription_id — those lift the date requirement and are the ' +
        'only way to reach history older than 180 days. ' +
        'Status/payment/marketplace values are free-form strings in the API (no enum published); ' +
        'an unknown value may be silently ignored rather than rejected, so verify results. ' +
        BOOLEAN_NOTE,
      inputSchema: {
        date_field: z
          .enum(['ordered_at', 'confirmed_at', 'cancelled_at'])
          .optional()
          .describe('Which date to filter on. Required unless contact_id/invoice_id/subscription_id is set.'),
        date_ini: DateOnly.optional().describe('Window start, YYYY-MM-DD.'),
        date_end: DateOnly.optional().describe('Window end, YYYY-MM-DD. Max 180 days from date_ini.'),
        contact_id: z.string().optional().describe('Contact UUID. Lifts the date requirement.'),
        invoice_id: z.string().optional().describe('Invoice UUID. Lifts the date requirement.'),
        subscription_id: z.string().optional().describe('Subscription UUID. Lifts the date requirement.'),
        contact_email: z.string().optional(),
        contact_doc: z.string().optional(),
        contact_name: z.string().optional(),
        product_id: z.string().optional().describe('Product UUID.'),
        transaction_status: z.array(z.string()).optional().describe('Free-form status values (e.g. approved).'),
        payment_types: z.array(z.string()).optional().describe('Free-form payment methods (e.g. credit_card, pix).'),
        marketplaces: z.array(z.string()).optional(),
        marketplace_id: z.string().optional(),
        affiliation_name: z.string().optional(),
        ...CursorInput,
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const { date_field, date_ini, date_end, max_pages, cursor, ...filters } = input;
        const exempt = DATE_EXEMPT_FILTERS.some((key) => filters[key] !== undefined);

        const query: Record<string, string | number | readonly string[] | undefined> = { ...filters };

        if (!exempt) {
          if (date_field === undefined || date_ini === undefined || date_end === undefined) {
            return fail(
              'A date window is required: provide date_field, date_ini and date_end (max 180 days). ' +
                'Alternatively filter by contact_id, invoice_id or subscription_id to skip dates entirely.',
            );
          }
          const window = checkWindow(date_ini, date_end, MAX_SEARCH_WINDOW_DAYS);
          if (!window.ok) return fail(window.reason ?? 'Invalid date window');
          query[`${date_field}_ini`] = date_ini;
          query[`${date_field}_end`] = date_end;
        } else if (date_field !== undefined && date_ini !== undefined && date_end !== undefined) {
          const window = checkWindow(date_ini, date_end, MAX_SEARCH_WINDOW_DAYS);
          if (!window.ok) return fail(window.reason ?? 'Invalid date window');
          query[`${date_field}_ini`] = date_ini;
          query[`${date_field}_end`] = date_end;
        }

        const result = await paginate(client, 'transactions', '/', { ...query, cursor }, max_pages);
        return ok({
          transactions: enrichDates(result.data),
          total_rows: result.total_rows,
          pages_fetched: result.pages_fetched,
          truncated: result.truncated,
          next_cursor: result.next_cursor,
          ...(result.truncated
            ? { note: `Stopped at ${result.pages_fetched} page(s); more results exist. Pass next_cursor or raise max_pages.` }
            : {}),
        });
      } catch (error) {
        return toToolError(error);
      }
    },
  );

  server.registerTool(
    'guru_get_transaction',
    {
      title: 'Get one Guru transaction',
      description: `Fetches a single transaction by Guru id or by marketplace pair. ${BOOLEAN_NOTE}`,
      inputSchema: { target: TransactionTarget },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ target }) => {
      try {
        const response = await client.get('transactions', targetPath(target));
        return ok({ transaction: enrichDates(response.body) });
      } catch (error) {
        return toToolError(error);
      }
    },
  );

  server.registerTool(
    'guru_get_transaction_activities',
    {
      title: 'Get the activity log of a Guru transaction',
      description:
        'Activity history for one transaction. Window max is 365 days here (not 180 as in search). ' +
        'With no dates the API returns the last 6 months.',
      inputSchema: {
        target: TransactionTarget,
        date_ini: DateOnly.optional().describe('YYYY-MM-DD. Required together with date_end.'),
        date_end: DateOnly.optional().describe('YYYY-MM-DD. Max 365 days from date_ini.'),
        cursor: z.string().optional(),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ target, date_ini, date_end, cursor }) => {
      try {
        if ((date_ini === undefined) !== (date_end === undefined)) {
          return fail('date_ini and date_end must be provided together, or both omitted.');
        }
        if (date_ini !== undefined && date_end !== undefined) {
          const window = checkWindow(date_ini, date_end, MAX_ACTIVITIES_WINDOW_DAYS);
          if (!window.ok) return fail(window.reason ?? 'Invalid date window');
        }
        const response = await client.get('transactions', `${targetPath(target)}/activities`, {
          created_at_ini: date_ini,
          created_at_end: date_end,
          cursor,
        });
        return ok({ activities: enrichDates(response.body) });
      } catch (error) {
        return toToolError(error);
      }
    },
  );

  server.registerTool(
    'guru_list_transaction_order_bumps',
    {
      title: 'List order bumps of a Guru transaction',
      description: 'Order bumps attached to one transaction.',
      inputSchema: { target: TransactionTarget },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ target }) => {
      try {
        const response = await client.get('transactions', `${targetPath(target)}/order-bumps`);
        return ok({ order_bumps: enrichDates(response.body) });
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
