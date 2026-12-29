import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { DateOnly } from '../domain/dates.js';
import { enrichDates } from '../domain/enrich.js';
import { paginate } from '../http/paginate.js';
import { BOOLEAN_NOTE, CursorInput, ok, toToolError } from './_shared.js';

export function registerContactTools(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_list_contacts',
    {
      title: 'Search Guru contacts',
      description: `Searches contacts. No 180-day limit documented here. ${BOOLEAN_NOTE}`,
      inputSchema: {
        email: z.string().optional(),
        name: z.string().optional(),
        doc: z.string().optional().describe('CPF/CNPJ.'),
        created_at_ini: DateOnly.optional(),
        created_at_end: DateOnly.optional(),
        ...CursorInput,
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ max_pages, cursor, ...filters }) => {
      try {
        const result = await paginate(client, 'contacts', '/', { ...filters, cursor }, max_pages);
        return ok({
          contacts: enrichDates(result.data),
          total_rows: result.total_rows,
          pages_fetched: result.pages_fetched,
          truncated: result.truncated,
          next_cursor: result.next_cursor,
        });
      } catch (error) {
        return toToolError(error);
      }
    },
  );

  server.registerTool(
    'guru_get_contact',
    {
      title: 'Get one Guru contact',
      description: `Fetches a single contact by id. ${BOOLEAN_NOTE}`,
      inputSchema: { id: z.string().min(1) },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id }) => {
      try {
        const response = await client.get('contacts', `/${encodeURIComponent(id)}`);
        return ok({ contact: enrichDates(response.body) });
      } catch (error) {
        return toToolError(error);
      }
    },
  );

  server.registerTool(
    'guru_contact_360',
    {
      title: 'Full history of one Guru contact (profile + transactions + subscriptions)',
      description:
        'Composite view of a contact: profile, all transactions and all subscriptions. ' +
        'Filtering transactions by contact_id is the ONLY way to escape the 180-day search window, ' +
        'so this is the correct tool for lifetime value and full purchase history. ' +
        BOOLEAN_NOTE,
      inputSchema: {
        id: z.string().min(1).describe('Contact UUID.'),
        include: z
          .array(z.enum(['profile', 'transactions', 'subscriptions']))
          .optional()
          .describe('Defaults to all three.'),
        max_pages: z.number().int().min(1).max(20).default(5),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ id, include, max_pages }) => {
      try {
        const want = new Set(include ?? ['profile', 'transactions', 'subscriptions']);
        const out: Record<string, unknown> = { contact_id: id };

        // Independent reads — run them together rather than serializing three round-trips.
        const [profile, transactions, subscriptions] = await Promise.all([
          want.has('profile')
            ? client.get('contacts', `/${encodeURIComponent(id)}`).then((r) => enrichDates(r.body))
            : Promise.resolve(undefined),
          want.has('transactions')
            ? paginate(client, 'transactions', '/', { contact_id: id }, max_pages)
            : Promise.resolve(undefined),
          want.has('subscriptions')
            ? paginate(client, 'subscriptions', '/', { contact_id: id }, max_pages)
            : Promise.resolve(undefined),
        ]);

        if (profile !== undefined) out['profile'] = profile;
        if (transactions !== undefined) {
          out['transactions'] = enrichDates(transactions.data);
          out['transactions_total_rows'] = transactions.total_rows;
          out['transactions_truncated'] = transactions.truncated;
          if (transactions.truncated) out['transactions_next_cursor'] = transactions.next_cursor;
        }
        if (subscriptions !== undefined) {
          out['subscriptions'] = enrichDates(subscriptions.data);
          out['subscriptions_total_rows'] = subscriptions.total_rows;
          out['subscriptions_truncated'] = subscriptions.truncated;
          if (subscriptions.truncated) out['subscriptions_next_cursor'] = subscriptions.next_cursor;
        }
        return ok(out);
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
