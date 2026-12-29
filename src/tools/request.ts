import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { enrichDates } from '../domain/enrich.js';
import { GURU_RESOURCES } from '../domain/resources.js';
import { ok, toToolError, BOOLEAN_NOTE } from './_shared.js';

/**
 * Read-only escape hatch.
 *
 * This tool has no `method` parameter — not "method is validated as GET", but the concept
 * does not exist here. The handler calls client.get(), which cannot issue a write. There is
 * no code path from this tool to a POST/DELETE; reaching one would require editing this file.
 *
 * That matters: if the escape hatch could write, every confirmation gate on the mutation
 * tools would be theatre, since any write could be routed through here instead.
 *
 * .strict() rejects `method`/`body` as unknown keys before the handler runs, and the
 * resource allowlist plus the path regex keep requests inside digitalmanager.guru/api/v2/.
 */
export function registerRequestTool(server: McpServer, client: GuruClient): void {
  server.registerTool(
    'guru_request',
    {
      title: 'Read any Guru GET endpoint (read-only escape hatch)',
      description:
        'Read-only escape hatch for any Guru GET endpoint without a dedicated tool. ' +
        'Cannot perform writes — mutations require their dedicated, confirmation-gated tools. ' +
        'Returns a single page; pass `cursor` to advance. ' +
        BOOLEAN_NOTE,
      inputSchema: {
        resource: z
          .enum(GURU_RESOURCES)
          .describe('Guru resource. Determines the base URL (https://digitalmanager.guru/api/v2/<resource>).'),
        path: z
          .string()
          .max(200)
          .describe('Path relative to the resource base, starting with "/". Example: "/{id}/activities" -> "/9b47.../activities". Use "/" for the collection root. No query string here.'),
        query: z
          .record(z.string(), z.union([z.string(), z.number(), z.array(z.string())]))
          .optional()
          .describe('Query parameters. Arrays become repeated keys (?k=a&k=b).'),
        cursor: z.string().optional().describe('Opaque cursor from a previous response.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
      // No _meta by design: this tool changes nothing, so demanding confirmation would be
      // noise that trains the user to click through prompts.
    },
    async ({ resource, path, query, cursor }) => {
      try {
        const response = await client.get(resource, path, { ...query, cursor });
        return ok({ status: response.status, body: enrichDates(response.body) as Record<string, unknown> });
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
