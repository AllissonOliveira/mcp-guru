import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Loads .env from the package root, resolved relative to this file rather than cwd.
 * The Claude Code process may launch from anywhere (Finder, Dock, another directory),
 * so cwd is not reliable and shell-exported vars are not guaranteed to exist.
 */
function loadDotEnv(): void {
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    process.loadEnvFile(resolve(packageRoot, '.env'));
  } catch {
    // No .env file. Not fatal: the server must still boot and list its tools so that
    // `claude mcp list` shows it connected. Tool calls surface the missing token instead.
  }
}

const ConfigSchema = z.object({
  /** Empty string means "not configured" — handled per-call, never at boot. */
  apiToken: z.string().default(''),
  rateLimitPerMin: z.coerce.number().int().min(1).max(360).default(300),
  unlockMinutes: z.coerce.number().int().min(1).max(60).default(15),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(): Config {
  loadDotEnv();
  return ConfigSchema.parse({
    apiToken: process.env['GURU_API_TOKEN'] ?? '',
    rateLimitPerMin: process.env['GURU_RATE_LIMIT_PER_MIN'] ?? undefined,
    unlockMinutes: process.env['GURU_UNLOCK_MINUTES'] ?? undefined,
  });
}

export const MISSING_TOKEN_MESSAGE =
  'GURU_API_TOKEN is not configured. Create a User Token at Guru Admin -> Meu Perfil -> ' +
  'Tokens API, then put it in mcp-guru/.env (see .env.example). Note: the Account Token ' +
  'from Admin -> Minha Conta -> API does NOT authenticate the API.';
