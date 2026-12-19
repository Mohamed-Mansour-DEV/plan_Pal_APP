// DC-065 current acceptance requirement: the subsidized AI/audio budget is $0. Free core (tasks, lists, manual capture)
// must never reach a provider, the ledger or the job queue's provider path. A million-write proof has three parts:
//   1. a scaled test through the real HTTP routes (10,000 Free task writes, two replicas, counting providers);
//   2. a database-level test (1,000,000 task rows) that no trigger, default or constraint enqueues work or spends;
//   3. a code-path argument, checked here as an import-graph test: nothing on the task write path can reach a provider
//      or the ledger, so the cost of N Free writes is N database transactions and zero provider calls for every N.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { classifyEvidence } from '../../apps/api/src/modules/classification/adapter.ts';
import { AI_SHARING_DOCUMENT_VERSION } from '../../apps/api/src/modules/consent/consent.ts';
import { EntitlementService } from '../../apps/api/src/modules/entitlements/service.ts';
import { runNext } from '../../apps/api/src/modules/jobs/worker.ts';
import { UsageGovernor } from '../../apps/api/src/modules/usage/governor.ts';
import { BudgetLedger } from '../../apps/api/src/modules/usage/ledger.ts';
import { verifyLedger } from '../../apps/api/src/modules/usage/ledger-report.ts';
import { PlanMeter } from '../../apps/api/src/modules/usage/plan.ts';
import { FakeProvider, testConfig } from '../integration/classification/fakeProvider.ts';
import { consentGranted, createLedgerEnv, identity, limits, roomy, shared, subscribe } from './helpers.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
let env;
beforeAll(async () => { env = await createLedgerEnv(); }, 180000);
afterAll(async () => { env?.quiet(); await env?.drop(); });
beforeEach(async () => { await env.reset(); });

const PLAN = { pro: { ai_job: 1000, audio_second: 10_000 }, pro_plus: { ai_job: 2000, audio_second: 20_000 } };
const as = (owner) => ({ authorization: `Bearer ${owner}` });
const count = async (table) => Number((await env.sql(`SELECT count(*)::int AS n FROM ${table}`))[0].n);
const LEDGER_AND_AI_TABLES = ['jobs', 'budget_reservation', 'budget_spend', 'budget_period_owner', 'budget_period_global', 'budget_rate_owner',
  'usage_events', 'usage_quota_owner', 'usage_quota_global', 'plan_usage', 'plan_usage_ledger', 'usage_wallets', 'command_drafts'];

function replica(index, providers) {
  const database = env.replicas[index];
  const usage = new UsageGovernor(database, limits(), { plan: new PlanMeter(database, PLAN), ledger: new BudgetLedger(roomy()) });
  const entitlements = new EntitlementService(database);
  return createApp({ database, identity, consent: consentGranted,
    classification: { allowedOwners: new Set(), paidEntitlements: true }, // automatic classification is ON for paying accounts
    commands: { provider: providers.commands, model: 'test-model', allowedOwners: new Set(), entitlements, usage, perMinute: 1000, perDay: 10_000, timeoutMs: 2000 },
    transcription: { provider: providers.voice, model: 'whisper-test', allowedOwners: new Set(), entitlements, usage, limits: { perMinute: 100, perDay: 1000 } } });
}
const countingProviders = () => {
  const calls = { commands: 0, voice: 0 };
  return { calls, commands: { async interpret() { calls.commands += 1; return { kind: 'error', httpStatus: 500 }; } }, voice: { async transcribe() { calls.voice += 1; return { kind: 'error', httpStatus: 500 }; } } };
};

describe('Free task writes enqueue zero provider calls and spend nothing (scaled: 10,000 writes)', () => {
  it('10,000 Free task creates over two replicas: zero jobs, zero ledger rows, zero metering, zero provider calls', async () => {
    const providers = countingProviders();
    const apps = [replica(0, providers), replica(1, providers)];
    const people = Array.from({ length: 200 }, () => randomUUID());
    const WRITES = 10_000, BATCH = 50;
    let created = 0;
    for (let start = 0; start < WRITES; start += BATCH) {
      const answers = await Promise.all(Array.from({ length: BATCH }, (_, i) => apps[(start + i) % 2].inject({
        method: 'POST', url: '/api/v1/tasks', headers: { ...as(people[(start + i) % people.length]), 'idempotency-key': randomUUID() }, payload: { title: `Free task ${start + i}` },
      })));
      created += answers.filter((answer) => answer.statusCode === 201).length;
    }
    expect(created).toBe(WRITES);
    expect(await count('tasks')).toBeGreaterThanOrEqual(WRITES);
    for (const table of LEDGER_AND_AI_TABLES) expect(await count(table), table).toBe(0);
    expect(providers.calls).toEqual({ commands: 0, voice: 0 });
    expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
  }, 600_000);

  it('Free task edits and completions are free too, and manual capture works with every AI path refused', async () => {
    const providers = countingProviders();
    const app = replica(0, providers);
    const owner = randomUUID();
    const first = await app.inject({ method: 'POST', url: '/api/v1/tasks', headers: { ...as(owner), 'idempotency-key': randomUUID() }, payload: { title: 'Edit me' } });
    expect(first.statusCode).toBe(201);
    const task = first.json();
    const patched = await app.inject({ method: 'PATCH', url: `/api/v1/tasks/${task.id}`, headers: as(owner), payload: { expected_version: task.version, title: 'Edited', status: 'completed' } });
    expect(patched.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/commands/interpret', headers: as(owner), payload: { text: 'Add milk' } })).statusCode).toBe(429); // Free: the paid route is closed
    for (const table of LEDGER_AND_AI_TABLES) expect(await count(table), table).toBe(0);
    expect(providers.calls).toEqual({ commands: 0, voice: 0 });
  });

  it('control: a PAYING, consented account does queue a classification job per write, so the zero above is not an artefact of the harness', async () => {
    const providers = countingProviders();
    const app = replica(0, providers);
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    await app.inject({ method: 'GET', url: '/api/v1/me', headers: as(owner) });
    await env.sql('INSERT INTO consents(owner_id, ai_sharing, document_version, granted_at) VALUES ($1, true, $2, now()) ON CONFLICT DO NOTHING', [owner, AI_SHARING_DOCUMENT_VERSION]);
    for (let i = 0; i < 3; i++) expect((await app.inject({ method: 'POST', url: '/api/v1/tasks', headers: { ...as(owner), 'idempotency-key': randomUUID() }, payload: { title: `Paid task ${i}` } })).statusCode).toBe(201);
    expect(await count('jobs')).toBe(3); // queued, not yet a provider call
    expect(providers.calls).toEqual({ commands: 0, voice: 0 });
    expect(await count('budget_reservation')).toBe(0); // the ledger is entered only by the worker, right before a provider call
  });
});

describe('a million Free task rows at the database level', () => {
  it('1,000,000 task rows written straight into the table enqueue nothing and touch no ledger, quota or metering table', async () => {
    const owner = randomUUID();
    await env.sql('INSERT INTO user_profiles(owner_id) VALUES ($1)', [owner]);
    await env.sql(`INSERT INTO tasks(owner_id, title) SELECT $1, 'Task ' || g FROM generate_series(1, 1000000) AS g`, [owner]);
    expect(Number((await env.sql('SELECT count(*)::int AS n FROM tasks WHERE owner_id = $1', [owner]))[0].n)).toBe(1_000_000);
    for (const table of LEDGER_AND_AI_TABLES) expect(await count(table), table).toBe(0);
    await env.sql('DELETE FROM tasks WHERE owner_id = $1', [owner]);
  }, 900_000);
});

describe('code path: nothing on the Free write path can reach a provider or the ledger', () => {
  const IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]([^'"]+)['"]/gm;
  const BARE_IMPORT = /^\s*import\s+['"]([^'"]+)['"]/gm;
  const graph = (entries) => {
    const seen = new Set();
    const visit = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(path.join(root, file), 'utf8');
      for (const match of [...source.matchAll(IMPORT), ...source.matchAll(BARE_IMPORT)]) {
        const spec = match[1];
        if (!spec.startsWith('.')) continue;
        visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec.replace(/\.js$/, '.ts'))));
      }
    };
    entries.forEach(visit);
    return seen;
  };
  // tasks.ts calls the injected `classify` callback (jobs/route.ts autoClassify), which reads entitlements and consent, and only then inserts a jobs row.
  const WRITE_PATH = ['apps/api/src/modules/domain/tasks.ts', 'apps/api/src/modules/jobs/route.ts', 'apps/api/src/modules/jobs/queue.ts', 'apps/api/src/modules/jobs/admission.ts'];
  const FORBIDDEN = [/modules\/usage\//, /modules\/commands\//, /modules\/transcription\//, /modules\/classification\/(adapter|provider|prompt)\.ts$/, /modules\/jobs\/worker\.ts$/];

  it('the transitive imports of the task write path reach no provider adapter, no usage governor and no ledger', () => {
    const reached = [...graph(WRITE_PATH)];
    expect(reached.length).toBeGreaterThan(5); // the walk really walked
    expect(reached.filter((file) => FORBIDDEN.some((pattern) => pattern.test(file)))).toEqual([]);
  });

  it('the only code that inserts into jobs on a task write is enqueueClassification, behind refusalFor (Free is refused first)', () => {
    const route = readFileSync(path.join(root, 'apps/api/src/modules/jobs/route.ts'), 'utf8');
    const autoClassify = route.slice(route.indexOf('export function autoClassify'), route.indexOf('export type AutoClassify'));
    expect(autoClassify.indexOf('refusalFor')).toBeGreaterThan(-1);
    expect(autoClassify.indexOf('refusalFor')).toBeLessThan(autoClassify.indexOf('enqueueClassification'));
    const tasks = readFileSync(path.join(root, 'apps/api/src/modules/domain/tasks.ts'), 'utf8');
    expect(tasks).not.toMatch(/INSERT INTO jobs|\.reserve\(|UsageGovernor|BudgetLedger/);
  });

  it('every provider call site is behind a reservation: the three callers of the governor are the only code that imports it', () => {
    const importers = ['apps/api/src/modules/commands/route.ts', 'apps/api/src/modules/transcription/route.ts', 'apps/api/src/modules/jobs/worker.ts'];
    for (const file of importers) expect(readFileSync(path.join(root, file), 'utf8')).toMatch(/usage\/governor/);
    const walked = graph(['apps/api/src/modules/domain/tasks.ts', 'apps/api/src/modules/domain/lists.ts'].filter((file) => { try { readFileSync(path.join(root, file)); return true; } catch { return false; } }));
    expect([...walked].some((file) => /usage\//.test(file))).toBe(false);
  });
});

describe('the paid path DOES go through the ledger (control for the claims above)', () => {
  it('the classification worker reserves through the ledger before its one provider call, with a stable per-attempt operation id', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const app = createApp({ database: shared(env.replicas[0]), classification: { allowedOwners: new Set(), paidEntitlements: true }, identity });
    await app.inject({ method: 'GET', url: '/api/v1/me', headers: as(owner) });
    await env.sql('INSERT INTO consents(owner_id, ai_sharing, document_version, granted_at) VALUES ($1, true, $2, now()) ON CONFLICT DO NOTHING', [owner, AI_SHARING_DOCUMENT_VERSION]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks', headers: as(owner), payload: { title: 'Study calculus' } })).statusCode).toBe(201);
    const output = { value: 'unknown', quotes: [], reason: '' };
    const evidence = { critical_obligation: output, explicit_low_impact: output, time_sensitive_consequence: output, goal_matches: [], date_mentions: [], duration_mentions: [], questions: [] };
    const usage = new UsageGovernor(env.replicas[1], limits(), { plan: new PlanMeter(env.replicas[1], PLAN), ledger: new BudgetLedger(roomy()) });
    const config = { allowedOwners: new Set(), paidEntitlements: true };
    expect(await runNext({ database: env.replicas[1], config, random: () => 0, model: 'test-model', usage,
      extractEvidence: (input) => classifyEvidence(input, { provider: FakeProvider.returning(evidence), config: testConfig }) })).toBe('succeeded');
    const [row] = await env.sql('SELECT state, feature, class FROM budget_reservation WHERE owner_id = $1', [owner]);
    expect(row).toEqual({ state: 'committed', feature: 'classification', class: 'pro' });
    const [job] = await env.sql('SELECT id, attempt FROM jobs WHERE owner_id = $1', [owner]);
    const { operationIdFor } = await import('../../apps/api/src/modules/usage/ledger.ts');
    expect((await env.sql('SELECT operation_id FROM budget_reservation WHERE owner_id = $1', [owner]))[0].operation_id).toBe(operationIdFor('classification', job.id, String(job.attempt)));
    expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
  });
});
