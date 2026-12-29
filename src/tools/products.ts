import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { enrichDates } from '../domain/enrich.js';
import { paginate } from '../http/paginate.js';
import { BOOLEAN_NOTE, CursorInput, ok, toToolError } from './_shared.js';

export function registerProductTools(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_list_products',
    {
      title: 'Search Guru products',
      description: `Searches products. No date window required. ${BOOLEAN_NOTE}`,
      inputSchema: {
        name: z.string().optional(),
        type: z.string().optional().describe('Free-form product type (e.g. product).'),
        marketplace_id: z.string().optional(),
        marketplaces: z.array(z.string()).optional().describe('Sent as the API\'s misspelled "markteplaces" parameter.'),
        is_hidden: z.union([z.literal(0), z.literal(1)]).optional().describe('0 or 1 — the API uses integers.'),
        is_trackable: z.union([z.literal(0), z.literal(1)]).optional(),
        ...CursorInput,
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ marketplaces, max_pages, cursor, ...filters }) => {
      try {
        const result = await paginate(
          client,
          'products',
          '/',
          {
            ...filters,
            // DO NOT FIX: the Guru API really spells this parameter "markteplaces".
            // Verified in products.yaml — it is the only spelling accepted. Correcting it
            // here would make the filter silently do nothing.
            markteplaces: marketplaces,
            cursor,
          },
          max_pages,
        );
        return ok({
          products: enrichDates(result.data),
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
    'guru_get_product',
    {
      title: 'Get one Guru product',
      description: `Fetches a single product by id. ${BOOLEAN_NOTE}`,
      inputSchema: { product_id: z.string().min(1) },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ product_id }) => {
      try {
        const response = await client.get('products', `/${encodeURIComponent(product_id)}`);
        return ok({ product: enrichDates(response.body) });
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
