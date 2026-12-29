import { z } from 'zod';
import { GuruConfigError, GuruHttpError, redact } from '../http/errors.js';

/**
 * Claude Code honours this: it forces a permission prompt on every call, even under
 * bypassPermissions, with no "don't ask again". The protocol's destructiveHint is only
 * a hint — this is the actual gate. Requires Claude Code >= 2.1.199.
 */
export const REQUIRES_INTERACTION = { 'anthropic/requiresUserInteraction': true } as const;

export interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** Returns both `content` and `structuredContent`: clients that read only one still work. */
export function ok(payload: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(redact(payload), null, 2) }],
    structuredContent: payload,
  };
}

/**
 * Operational failures travel inside the result with isError, not as thrown protocol
 * errors — otherwise the model cannot see what went wrong and self-correct.
 */
export function fail(message: string, details?: Record<string, unknown>): ToolResult {
  const payload = { error: message, ...(details === undefined ? {} : { details: redact(details) }) };
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError: true,
  };
}

/** Turns any thrown error into a tool-visible result, keeping the token out of the output. */
export function toToolError(error: unknown): ToolResult {
  if (error instanceof GuruConfigError) return fail(error.message);
  if (error instanceof GuruHttpError) {
    return fail(error.message, { status: error.status, body: error.body });
  }
  if (error instanceof z.ZodError) {
    return fail('Invalid input', { issues: error.issues });
  }
  return fail(error instanceof Error ? error.message : String(error));
}

export const CursorInput = {
  cursor: z.string().optional().describe('Opaque cursor from a previous response (next_cursor).'),
  max_pages: z
    .number()
    .int()
    .min(1)
    .max(20)
    .default(3)
    .describe('Pages to auto-fetch (50 rows each). Result reports truncated=true if more remain.'),
};

/** Booleans come back as 0/1 from the API and are preserved as-is. Documented per tool. */
export const BOOLEAN_NOTE = 'Note: the Guru API returns booleans as 0/1; values are preserved as-is.';
