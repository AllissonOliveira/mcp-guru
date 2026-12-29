import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { DateOnly } from '../domain/dates.js';
import { enrichDates } from '../domain/enrich.js';
import { paginate } from '../http/paginate.js';
import { CursorInput, ok, toToolError } from './_shared.js';

export function registerTrackingTools(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_list_traffic_cost',
    {
      title: 'List Guru traffic cost (media spend)',
      description:
        'Traffic cost records. The only Guru endpoint that reports media spend — pair it with ' +
        'guru_revenue_summary for ROI. clicked_at_ini and clicked_at_end are required by the API.',
      inputSchema: {
        clicked_at_ini: DateOnly.describe('Required by the API. YYYY-MM-DD.'),
        clicked_at_end: DateOnly.describe('Required by the API. YYYY-MM-DD.'),
        products: z.array(z.string()).optional().describe('Product ids.'),
        users: z.array(z.string()).optional().describe('Owner ids.'),
        publishers: z.array(z.string()).optional().describe('Traffic sources.'),
        types: z.array(z.string()).optional(),
        tracking_name: z.string().optional(),
        utm_campaign: z.string().optional(),
        utm_content: z.string().optional(),
        utm_medium: z.string().optional(),
        ...CursorInput,
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ max_pages, cursor, ...filters }) => {
      try {
        const result = await paginate(client, 'trackings', '/trafficcost', { ...filters, cursor }, max_pages);
        return ok({
          traffic_cost: enrichDates(result.data),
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
}
