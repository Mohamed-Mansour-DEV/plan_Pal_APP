import { ConfigurationError } from '../config.js';

/**
 * DC-046 connection pool bounds. Every API replica holds at most `max` connections, so the total
 * the database must accept is replicas x max plus workers and maintenance (see
 * docs/runbooks/data-growth-and-migration.md). Defaults keep the previous behavior (5 connections,
 * 1 s connect timeout) and add statement and idle-transaction limits so one slow or abandoned
 * query cannot hold a connection forever.
 */
export type DatabasePoolConfig = Readonly<{
  max: number;
  connectionTimeoutMs: number;
  idleTimeoutMs: number;
  statementTimeoutMs: number;
  idleInTransactionTimeoutMs: number;
}>;

export const DEFAULT_POOL_CONFIG: DatabasePoolConfig = Object.freeze({
  max: 5,
  connectionTimeoutMs: 1000,
  idleTimeoutMs: 30_000,
  statementTimeoutMs: 15_000,
  idleInTransactionTimeoutMs: 30_000,
});

const FIELDS = [
  ['DB_POOL_MAX', 'max', 1, 50],
  ['DB_POOL_CONNECTION_TIMEOUT_MS', 'connectionTimeoutMs', 100, 10_000],
  ['DB_POOL_IDLE_TIMEOUT_MS', 'idleTimeoutMs', 1_000, 600_000],
  ['DB_STATEMENT_TIMEOUT_MS', 'statementTimeoutMs', 500, 120_000],
  ['DB_IDLE_IN_TRANSACTION_TIMEOUT_MS', 'idleInTransactionTimeoutMs', 1_000, 300_000],
] as const;

/** Reads optional pool settings. Invalid values fail startup naming the variable only, never the value. */
export function readDatabasePoolConfig(env: Readonly<Record<string, string | undefined>>): DatabasePoolConfig {
  const errors: string[] = [];
  const config: Record<string, number> = { ...DEFAULT_POOL_CONFIG };
  for (const [name, key, min, max] of FIELDS) {
    const raw = env[name];
    if (raw === undefined || raw === '') continue;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) errors.push(name);
    else config[key] = value;
  }
  if (errors.length) throw new ConfigurationError(errors);
  return Object.freeze(config) as DatabasePoolConfig;
}
