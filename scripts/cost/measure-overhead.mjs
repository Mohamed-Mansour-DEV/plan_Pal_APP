/**
 * DC-048 measurement: what one reserve + settle round trip of the limits module costs on a LOCAL PostgreSQL
 * (a throwaway database on the loopback address from DATABASE_URL). It measures only the module's own
 * database work. It says nothing about production, provider latency, provider prices or real usage.
 *
 *   npm run measure:dc048          writes docs/evidence/dc048/overhead-measurement.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { UsageGovernor, DEFAULT_USAGE_LIMITS } from '../../apps/api/src/modules/usage/governor.ts';
import { createScratchDatabase, dropScratchDatabase, migrate } from '../db/dc046-lib.mjs';

const SEQUENTIAL = 300;
const CONCURRENT = 400;
const WIDTH = 16;
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * q) - 1)];
  return { count: sorted.length, meanMs: +(sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(3), p50Ms: +at(0.5).toFixed(3), p95Ms: +at(0.95).toFixed(3), maxMs: +sorted.at(-1).toFixed(3) };
};

const scratch = await createScratchDatabase('planpal_dc046');
try {
  migrate(scratch.url);
  const limits = { ...DEFAULT_USAGE_LIMITS, owner: { aiJobsPerDay: 1e9, tokensPerDay: 1e12, audioSecondsPerDay: 1e9 },
    global: { aiJobsPerDay: 1e12, tokensPerDay: 1e12, audioSecondsPerDay: 1e12 }, spike: { ...DEFAULT_USAGE_LIMITS.spike, callsPerWindow: 1e9, costMicrosPerWindow: 1e15 } };
  const database = new PostgresDatabase(scratch.url.href);
  const governor = new UsageGovernor(database, limits);
  const version = (await (async () => { const c = new pg.Client({ connectionString: scratch.url.href }); await c.connect(); try { return (await c.query('SHOW server_version')).rows[0].server_version; } finally { await c.end(); } })());
  const one = async (owner) => {
    const started = performance.now();
    const reserved = await governor.reserve({ owner, feature: 'command', model: 'measure-model', inputTokens: 900, outputTokens: 250 });
    if (!reserved.ok) throw new Error('Unexpected refusal while measuring.');
    const reservedAt = performance.now();
    await governor.settle(reserved.ticket, { inputTokens: 800, outputTokens: 200 });
    return { reserve: reservedAt - started, total: performance.now() - started };
  };
  const owner = randomUUID();
  for (let i = 0; i < 20; i++) await one(owner); // warm-up, not counted
  const sequential = [];
  for (let i = 0; i < SEQUENTIAL; i++) sequential.push(await one(owner));
  const owners = Array.from({ length: WIDTH }, () => randomUUID());
  const concurrent = [];
  const began = performance.now();
  let next = 0;
  await Promise.all(owners.map(async (who) => { while (next < CONCURRENT) { next += 1; concurrent.push(await one(who)); } }));
  const seconds = (performance.now() - began) / 1000;
  const result = {
    note: 'MEASURED on a local throwaway PostgreSQL only. Module overhead (database round trips), not provider time, not production.',
    environment: { node: process.version, platform: `${os.platform()} ${os.arch()}`, cpus: os.cpus().length, postgres: version, poolMax: 5 },
    sequential: { reserve: stats(sequential.map((x) => x.reserve)), reservePlusSettle: stats(sequential.map((x) => x.total)) },
    concurrent: { workers: WIDTH, roundTrips: concurrent.length, wallSeconds: +seconds.toFixed(3), roundTripsPerSecond: +(concurrent.length / seconds).toFixed(1), reservePlusSettle: stats(concurrent.map((x) => x.total)) },
  };
  await database.close();
  const target = fileURLToPath(new URL('../../docs/evidence/dc048/overhead-measurement.json', import.meta.url));
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} finally {
  await dropScratchDatabase(scratch.name);
}
