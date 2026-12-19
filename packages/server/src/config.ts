import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  host: string;
  port: number;
  engineBin: string;
  evalDir: string;
  evalName: string;
  threads: number;
  hashMb: number;
  fvScale: number;
  maxMultiPv: number;
  maxSessions: number;
  idleTimeoutMs: number;
  maxInfiniteSearchMs: number;
  staticDir: string | null;
}

function parseIntEnv(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function loadServerConfig(): ServerConfig {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(currentDir, '../../..');

  const defaultThreads = Math.min(
    Math.max(1, os.availableParallelism() - 1),
    4,
  );

  const staticDirEnv = process.env.STATIC_DIR?.trim();

  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port: parseIntEnv('PORT', 3000, 1, 65535),
    engineBin:
      process.env.ENGINE_BIN?.trim() ||
      path.join(repoRoot, 'packages/server/bin/yaneuraou'),
    evalDir:
      process.env.EVAL_DIR?.trim() ||
      path.join(repoRoot, 'packages/web/public/eval/mini'),
    evalName: process.env.EVAL_NAME?.trim() || 'つようら王11mini',
    threads: parseIntEnv('ENGINE_THREADS', defaultThreads, 1, 64),
    hashMb: parseIntEnv('ENGINE_HASH_MB', 256, 16, 16384),
    fvScale: parseIntEnv('ENGINE_FV_SCALE', 24, 1, 100),
    maxMultiPv: parseIntEnv('ENGINE_MAX_MULTIPV', 5, 1, 10),
    maxSessions: parseIntEnv('MAX_SESSIONS', 4, 1, 32),
    idleTimeoutMs: parseIntEnv('IDLE_TIMEOUT_MS', 300_000, 10_000, 3_600_000),
    maxInfiniteSearchMs: parseIntEnv(
      'MAX_INFINITE_SEARCH_MS',
      120_000,
      5_000,
      600_000,
    ),
    staticDir: staticDirEnv ? path.resolve(staticDirEnv) : null,
  };
}
