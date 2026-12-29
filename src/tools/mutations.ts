import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { GuruClient } from '../http/client.js';
import { enrichDates } from '../domain/enrich.js';
import { fail, ok, REQUIRES_INTERACTION, toToolError } from './_shared.js';
import type { MutationLock } from './lock.js';
import { describeTarget, targetPath, TransactionTarget, type TransactionTargetInput } from './transactions.js';

const ConfirmInput = z
  .boolean()
  .default(false)
  .describe('Must be true to execute. With false (default) nothing is sent — you get a payload preview instead.');

interface Preview {
  method: string;
  url_path: string;
  body: unknown;
  resolved: unknown;
}

function previewResult(preview: Preview, warning: string): ReturnType<typeof ok> {
  return ok({
    executed: false,
    preview,
    warning,
    next_step: 'Review the payload above with the user. Re-call with confirm:true to execute.',
  });
}

/**
 * For irreversible operations: ask the user to type the id back.
 *
 * Only used on the MAX tier. Applying this friction everywhere would train the user to
 * approve on autopilot, which kills the gate by desensitization rather than by bypass.
 *
 * Fails closed: if the client cannot elicit, the mutation is refused rather than run
 * unconfirmed.
 */
async function requireTypedConfirmation(
  server: McpServer,
  expected: string,
  message: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const capabilities = server.server.getClientCapabilities();
  if (capabilities?.elicitation === undefined) {
    return {
      ok: false,
      reason:
        'This client does not support elicitation, which is required to confirm an irreversible ' +
        'operation. Refusing to proceed.',
    };
  }

  const result = await server.server.elicitInput({
    mode: 'form',
    message,
    requestedSchema: {
      type: 'object',
      properties: {
        typed_id: { type: 'string', title: `Type "${expected}" to confirm`, minLength: 1 },
      },
      required: ['typed_id'],
    },
  });

  if (result.action !== 'accept') return { ok: false, reason: `User ${result.action}ed the confirmation.` };
  const typed = result.content?.['typed_id'];
  if (typeof typed !== 'string' || typed.trim() !== expected) {
    return { ok: false, reason: 'The typed id did not match. Aborting.' };
  }
  return { ok: true };
}

/** Fetches the transaction so the preview shows money and a human, not just a UUID. */
async function resolveTransaction(client: GuruClient, target: TransactionTargetInput): Promise<unknown> {
  try {
    const response = await client.get('transactions', targetPath(target));
    const body = response.body as Record<string, unknown> | null;
    const data = (body?.['data'] ?? body) as Record<string, unknown> | undefined;
    const payment = (data?.['payment'] ?? {}) as Record<string, unknown>;
    const contact = (data?.['contact'] ?? {}) as Record<string, unknown>;
    const product = (data?.['product'] ?? {}) as Record<string, unknown>;
    return {
      status: data?.['status'],
      total: payment['total'],
      currency: payment['currency'],
      method: payment['method'],
      contact_name: contact['name'],
      contact_email: contact['email'],
      product_name: product['name'],
      dates: enrichDates(data?.['dates']),
    };
  } catch (error) {
    return { resolve_error: error instanceof Error ? error.message : String(error) };
  }
}

export function registerMutationTools(
  server: McpServer,
  client: GuruClient,
  lock: MutationLock,
): RegisteredTool[] {
  const tools: RegisteredTool[] = [];

  // ---- MAX tier: irreversible, moves real money -------------------------------------

  tools.push(
    server.registerTool(
      'guru_refund_transaction',
      {
        title: 'Refund a Guru transaction (IRREVERSIBLE — moves real money)',
        description:
          'Refunds a transaction. IRREVERSIBLE. With confirm:false (default) returns a preview ' +
          'including the amount, currency and buyer, without calling the API.',
        inputSchema: {
          target: TransactionTarget,
          comment: z.string().min(1).describe('Refund reason. Required by the API.'),
          confirm: ConfirmInput,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        _meta: REQUIRES_INTERACTION,
      },
      async ({ target, comment, confirm }) => {
        try {
          lock.assertUnlocked();
          const path = `${targetPath(target)}/refund`;
          if (!confirm) {
            return previewResult(
              { method: 'POST', url_path: `transactions${path}`, body: { comment }, resolved: await resolveTransaction(client, target) },
              'IRREVERSIBLE: this refunds real money to the buyer.',
            );
          }
          const typed = await requireTypedConfirmation(
            server,
            describeTarget(target),
            `IRREVERSIBLE REFUND of transaction ${describeTarget(target)}. This returns real money to the buyer and cannot be undone.`,
          );
          if (!typed.ok) return fail(typed.reason);

          const response = await client.post('transactions', path, { comment });
          return ok({ executed: true, status: response.status, result: enrichDates(response.body) });
        } catch (error) {
          return toToolError(error);
        }
      },
    ),
  );

  tools.push(
    server.registerTool(
      'guru_chargeback_transaction',
      {
        title: 'Mark a Guru transaction as chargeback (IRREVERSIBLE)',
        description:
          'Marks a transaction as chargeback. IRREVERSIBLE and has consequences with the acquirer. ' +
          'With confirm:false (default) returns a preview without calling the API.',
        inputSchema: {
          target: TransactionTarget,
          comment: z.string().min(1).describe('Reason. Required by the API.'),
          confirm: ConfirmInput,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        _meta: REQUIRES_INTERACTION,
      },
      async ({ target, comment, confirm }) => {
        try {
          lock.assertUnlocked();
          const path = `${targetPath(target)}/chargeback`;
          if (!confirm) {
            return previewResult(
              { method: 'POST', url_path: `transactions${path}`, body: { comment }, resolved: await resolveTransaction(client, target) },
              'IRREVERSIBLE: chargeback has consequences with the payment acquirer.',
            );
          }
          const typed = await requireTypedConfirmation(
            server,
            describeTarget(target),
            `IRREVERSIBLE CHARGEBACK on transaction ${describeTarget(target)}. This has consequences with the acquirer and cannot be undone.`,
          );
          if (!typed.ok) return fail(typed.reason);

          const response = await client.post('transactions', path, { comment });
          return ok({ executed: true, status: response.status, result: enrichDates(response.body) });
        } catch (error) {
          return toToolError(error);
        }
      },
    ),
  );

  tools.push(
    server.registerTool(
      'guru_anonymize_contact',
      {
        title: 'Anonymize a Guru contact (IRREVERSIBLE — LGPD)',
        description:
          'Permanently anonymizes a contact. IRREVERSIBLE. Contacts with an active subscription ' +
          'cannot be anonymized. With confirm:false (default) returns a preview.',
        inputSchema: {
          id: z.string().min(1).describe('Contact UUID.'),
          confirm: ConfirmInput,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        _meta: REQUIRES_INTERACTION,
      },
      async ({ id, confirm }) => {
        try {
          lock.assertUnlocked();
          const path = `/${encodeURIComponent(id)}/anonymize`;
          if (!confirm) {
            let resolved: unknown;
            try {
              resolved = enrichDates((await client.get('contacts', `/${encodeURIComponent(id)}`)).body);
            } catch (error) {
              resolved = { resolve_error: error instanceof Error ? error.message : String(error) };
            }
            return previewResult(
              { method: 'POST', url_path: `contacts${path}`, body: null, resolved },
              'IRREVERSIBLE: contact personal data is destroyed and cannot be recovered (LGPD).',
            );
          }
          const typed = await requireTypedConfirmation(
            server,
            id,
            `IRREVERSIBLE ANONYMIZATION of contact ${id}. Personal data will be destroyed permanently.`,
          );
          if (!typed.ok) return fail(typed.reason);

          const response = await client.post('contacts', path);
          return ok({ executed: true, status: response.status, result: response.body });
        } catch (error) {
          return toToolError(error);
        }
      },
    ),
  );

  // ---- HIGH tier: reversible, but affects the customer relationship -------------------

  tools.push(
    server.registerTool(
      'guru_cancel_subscription',
      {
        title: 'Cancel a Guru subscription',
        description:
          'Cancels a subscription. With cancel_at_cycle_end:true it is reversible via the Guru admin ' +
          '(DELETE /cancel-at-cycle-end); immediate cancellation is not. confirm:false returns a preview.',
        inputSchema: {
          id: z.string().min(1).describe('Subscription UUID or subscription_code.'),
          cancel_at_cycle_end: z
            .boolean()
            .describe('true = cancel at the end of the current cycle (reversible). false = cancel now.'),
          comment: z.string().min(1).describe('Reason. Required by the API.'),
          confirm: ConfirmInput,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
        _meta: REQUIRES_INTERACTION,
      },
      async ({ id, cancel_at_cycle_end, comment, confirm }) => {
        try {
          lock.assertUnlocked();
          const path = `/${encodeURIComponent(id)}/cancel`;
          const body = { cancel_at_cycle_end, comment };
          if (!confirm) {
            let resolved: unknown;
            try {
              resolved = enrichDates((await client.get('subscriptions', `/${encodeURIComponent(id)}`)).body);
            } catch (error) {
              resolved = { resolve_error: error instanceof Error ? error.message : String(error) };
            }
            return previewResult(
              { method: 'POST', url_path: `subscriptions${path}`, body, resolved },
              cancel_at_cycle_end
                ? 'Cancels at cycle end — reversible while the cycle is still open.'
                : 'IMMEDIATE cancellation — not reversible through this tool.',
            );
          }
          const response = await client.post('subscriptions', path, body);
          return ok({ executed: true, status: response.status, result: enrichDates(response.body) });
        } catch (error) {
          return toToolError(error);
        }
      },
    ),
  );

  // ---- MEDIUM tier: reversible ------------------------------------------------------

  tools.push(
    server.registerTool(
      'guru_subscription_coupon',
      {
        title: 'Add or remove a coupon on a Guru subscription',
        description: 'Adds or removes a coupon from a subscription. Reversible. confirm:false returns a preview.',
        inputSchema: {
          id: z.string().min(1).describe('Subscription UUID or subscription_code.'),
          action: z.enum(['add', 'remove']),
          coupon_code: z.string().min(1),
          confirm: ConfirmInput,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        _meta: REQUIRES_INTERACTION,
      },
      async ({ id, action, coupon_code, confirm }) => {
        try {
          lock.assertUnlocked();
          const path = `/${encodeURIComponent(id)}/coupons`;
          const body = { coupon_code };
          const method = action === 'add' ? 'POST' : 'DELETE';
          if (!confirm) {
            return previewResult(
              { method, url_path: `subscriptions${path}`, body, resolved: { subscription_id: id, action } },
              'Reversible: the opposite action restores the previous state.',
            );
          }
          // Note: remove is a DELETE that carries a body — required by this endpoint.
          const response =
            action === 'add'
              ? await client.post('subscriptions', path, body)
              : await client.del('subscriptions', path, body);
          return ok({ executed: true, status: response.status, result: enrichDates(response.body) });
        } catch (error) {
          return toToolError(error);
        }
      },
    ),
  );

  return tools;
}
