import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { GuruClient } from '../../src/http/client.js';
import { MutationLock, registerLockTools } from '../../src/tools/lock.js';
import { registerMutationTools } from '../../src/tools/mutations.js';
import { registerRequestTool } from '../../src/tools/request.js';

/**
 * These tests encode the two properties the whole safety design rests on. If someone
 * (including a future me) weakens either, this fails loudly rather than silently turning
 * the confirmation gate into theatre.
 */

const REQUIRES_INTERACTION_KEY = 'anthropic/requiresUserInteraction';

function buildServer(): { server: McpServer; lock: MutationLock } {
  const server = new McpServer({ name: 'test', version: '0' });
  const client = new GuruClient({ apiToken: 'dummy', rateLimitPerMin: 300, unlockMinutes: 15 });
  const lock = new MutationLock(15);
  registerRequestTool(server, client);
  registerLockTools(server, lock);
  lock.govern(registerMutationTools(server, client, lock));
  return { server, lock };
}

/** Reaches into the SDK's private registry — the only way to assert on registration. */
function registeredTools(server: McpServer): Record<string, { enabled: boolean; _meta?: Record<string, unknown>; annotations?: Record<string, unknown>; inputSchema?: unknown }> {
  return (server as unknown as { _registeredTools: Record<string, never> })._registeredTools;
}

describe('mutation gate invariants', () => {
  it('registers every mutation disabled, so none is visible at boot', () => {
    const { server } = buildServer();
    const tools = registeredTools(server);

    const mutations = Object.entries(tools).filter(([, t]) => t.annotations?.['readOnlyHint'] === false && t.annotations?.['destructiveHint'] !== undefined);
    expect(mutations.length).toBeGreaterThan(0);

    for (const [name, tool] of Object.entries(tools)) {
      if (name.startsWith('guru_unlock') || name.startsWith('guru_lock')) continue;
      if (tool.annotations?.['destructiveHint'] === true) {
        expect(tool.enabled, `${name} must start disabled`).toBe(false);
      }
    }
  });

  it('gives every destructive tool the interaction gate', () => {
    const { server } = buildServer();

    for (const [name, tool] of Object.entries(registeredTools(server))) {
      if (tool.annotations?.['destructiveHint'] !== true) continue;
      expect(tool._meta?.[REQUIRES_INTERACTION_KEY], `${name} is destructive but not gated`).toBe(true);
    }
  });

  it('gates the unlock tool itself — it is the door to every mutation', () => {
    const { server } = buildServer();
    expect(registeredTools(server)['guru_unlock_mutations']?._meta?.[REQUIRES_INTERACTION_KEY]).toBe(true);
  });

  it('does not gate the lock tool — locking must never be discouraged', () => {
    const { server } = buildServer();
    expect(registeredTools(server)['guru_lock_mutations']?._meta?.[REQUIRES_INTERACTION_KEY]).toBeUndefined();
  });
});

describe('guru_request is read-only by construction', () => {
  it('has no method or body parameter at all', () => {
    // Not "method is validated as GET" — the concept must not exist. A future passthrough
    // would make every mutation reachable through this tool, bypassing all gates.
    const { server } = buildServer();
    const schema = registeredTools(server)['guru_request']?.inputSchema as Record<string, unknown> | undefined;

    expect(schema).toBeDefined();
    expect(Object.keys(schema ?? {})).not.toContain('method');
    expect(Object.keys(schema ?? {})).not.toContain('body');
  });

  it('is annotated read-only and carries no interaction gate', () => {
    const { server } = buildServer();
    const tool = registeredTools(server)['guru_request'];

    expect(tool?.annotations?.['readOnlyHint']).toBe(true);
    expect(tool?._meta?.[REQUIRES_INTERACTION_KEY]).toBeUndefined();
  });
});

describe('MutationLock', () => {
  it('enables and disables the governed tools', () => {
    const { server, lock } = buildServer();
    const refund = () => registeredTools(server)['guru_refund_transaction'];

    expect(refund()?.enabled).toBe(false);
    lock.unlock(5);
    expect(refund()?.enabled).toBe(true);
    lock.lock();
    expect(refund()?.enabled).toBe(false);
  });

  it('reports locked once the window has passed', () => {
    const lock = new MutationLock(15);
    lock.govern([]);
    expect(lock.isUnlocked).toBe(false);
    lock.unlock(1);
    expect(lock.isUnlocked).toBe(true);
    lock.lock();
    expect(lock.isUnlocked).toBe(false);
  });

  it('refuses mutations while locked', () => {
    const lock = new MutationLock(15);
    lock.govern([]);
    expect(() => lock.assertUnlocked()).toThrow(/locked/i);
    lock.unlock(1);
    expect(() => lock.assertUnlocked()).not.toThrow();
  });
});
