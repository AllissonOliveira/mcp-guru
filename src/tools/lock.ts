import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ok, REQUIRES_INTERACTION } from './_shared.js';

/**
 * Ephemeral mutation lock.
 *
 * Mutation tools are registered at boot and immediately disabled, so they do not appear
 * in tools/list at all. Unlocking is a tool call that always prompts the user (via
 * REQUIRES_INTERACTION), enables them, and starts an auto-relock timer.
 *
 * State lives only in this process. It is never written to disk, so restarting the
 * server — or closing Claude Code — always returns to the locked state. There is no
 * "I left it unlocked last week".
 *
 * This is weaker than a file-level switch: a mutation is now one approved call away
 * rather than a code edit. What holds the line is that the prompt cannot be suppressed
 * by any permission mode, the window auto-expires, and unlocking does NOT bypass the
 * per-mutation gates (confirm + preview + elicitation) — it only makes the tools visible.
 */
export class MutationLock {
  private tools: RegisteredTool[] = [];
  private timer: NodeJS.Timeout | undefined;
  private unlockedUntil: number | undefined;

  constructor(private readonly defaultMinutes: number) {}

  /** Registers the mutation tools under this lock and disables them immediately. */
  govern(tools: RegisteredTool[]): void {
    this.tools = tools;
    for (const tool of tools) tool.disable();
  }

  get isUnlocked(): boolean {
    return this.unlockedUntil !== undefined && Date.now() < this.unlockedUntil;
  }

  unlock(minutes: number): { until: number; toolNames: number } {
    this.clearTimer();
    for (const tool of this.tools) tool.enable(); // SDK emits tools/list_changed
    this.unlockedUntil = Date.now() + minutes * 60_000;
    this.timer = setTimeout(() => this.lock(), minutes * 60_000);
    this.timer.unref?.(); // never keep the process alive just to relock
    return { until: this.unlockedUntil, toolNames: this.tools.length };
  }

  lock(): void {
    this.clearTimer();
    for (const tool of this.tools) tool.disable();
    this.unlockedUntil = undefined;
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Guard for mutation handlers: refuses to run while locked. */
  assertUnlocked(): void {
    if (!this.isUnlocked) {
      throw new Error(
        'Mutation tools are locked. Call guru_unlock_mutations first — it will ask the user to approve.',
      );
    }
  }

  defaultWindowMinutes(): number {
    return this.defaultMinutes;
  }
}

export function registerLockTools(server: McpServer, lock: MutationLock): void {
  server.registerTool(
    'guru_unlock_mutations',
    {
      title: 'Unlock Guru mutation tools (asks the user to approve)',
      description:
        'Temporarily makes the Guru mutation tools (refund, chargeback, cancel subscription, ' +
        'anonymize contact, subscription coupon) available. Always asks the user to approve. ' +
        'Auto-relocks when the window expires, and the lock resets on server restart. ' +
        'Unlocking does not skip per-mutation confirmation — each write still requires confirm:true.',
      inputSchema: {
        minutes: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe('How long the unlock stays open. Defaults to GURU_UNLOCK_MINUTES (15).'),
        reason: z.string().min(1).describe('Why the unlock is needed. Shown to the user.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: REQUIRES_INTERACTION,
    },
    async ({ minutes, reason }) => {
      const window = minutes ?? lock.defaultWindowMinutes();
      const { until, toolNames } = lock.unlock(window);
      return ok({
        unlocked: true,
        reason,
        minutes: window,
        until_iso: new Date(until).toISOString(),
        tools_enabled: toolNames,
        note: 'Each mutation still requires confirm:true and shows a payload preview first.',
      });
    },
  );

  server.registerTool(
    'guru_lock_mutations',
    {
      title: 'Re-lock Guru mutation tools immediately',
      description: 'Hides the Guru mutation tools again, before the unlock window expires.',
      // No _meta: locking is always safe, and gating it would discourage locking early.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: {},
    },
    async () => {
      lock.lock();
      return ok({ locked: true });
    },
  );
}
