#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { GuruClient } from './http/client.js';
import { registerAnalyticsTools } from './tools/analytics.js';
import { registerContactTools } from './tools/contacts.js';
import { MutationLock, registerLockTools } from './tools/lock.js';
import { registerMutationTools } from './tools/mutations.js';
import { registerProductTools } from './tools/products.js';
import { registerRequestTool } from './tools/request.js';
import { registerSubscriptionTools } from './tools/subscriptions.js';
import { registerTrackingTools } from './tools/trackings.js';
import { registerTransactionTools } from './tools/transactions.js';

/**
 * stdout is the JSON-RPC transport. Anything written there that is not a protocol
 * message corrupts the stream and kills the server, so all logging goes to stderr.
 */
function log(message: string): void {
  process.stderr.write(`[mcp-guru] ${message}\n`);
}

async function main(): Promise<void> {
  // No network I/O, no YAML parsing, nothing slow: the client kills servers that take
  // longer than 30s to boot.
  const config = loadConfig();

  const server = new McpServer({ name: 'mcp-guru', version: '0.1.0' });
  const client = new GuruClient(config);
  const lock = new MutationLock(config.unlockMinutes);

  registerTransactionTools(server, client);
  registerSubscriptionTools(server, client);
  registerProductTools(server, client);
  registerContactTools(server, client);
  registerTrackingTools(server, client);
  registerAnalyticsTools(server, client);
  registerRequestTool(server, client);
  registerLockTools(server, lock);

  // Mutations are registered, then immediately disabled by the lock — they do not appear
  // in tools/list until the user approves an unlock.
  lock.govern(registerMutationTools(server, client, lock));

  // A missing token must not stop the boot — the server should still connect and list
  // its tools so `claude mcp list` shows it healthy. Calls surface the problem instead.
  if (config.apiToken === '') {
    log('GURU_API_TOKEN is not set — tools will return a configuration error until it is.');
  }

  await server.connect(new StdioServerTransport());
  log('ready');
}

main().catch((error: unknown) => {
  log(`fatal: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
