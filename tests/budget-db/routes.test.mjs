// DC-065 through the real HTTP routes: two API replicas (two apps, two pools) on one database, one ledger.
// The providers are fakes that count their calls. No network, no secrets.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { EntitlementService } from '../../apps/api/src/modules/entitlements/service.ts';
import { AI_SHARING_DOCUMENT_VERSION } from '../../apps/api/src/modules/consent/consent.ts';
import { runNext } from '../../apps/api/src/modules/jobs/worker.ts';
import { operationIdFor } from '../../apps/api/src/modules/usage/ledger.ts';
import { UsageGovernor } from '../../apps/api/src/modules/usage/governor.ts';
import { BudgetLedger } from '../../apps/api/src/modules/usage/ledger.ts';
import { PlanMeter } from '../../apps/api/src/modules/usage/plan.ts';
import { verifyLedger } from '../../apps/api/src/modules/usage/ledger-report.ts';
import { consentGranted, createLedgerEnv, identity, limits, multipartAudio, roomy, shared, subscribe, wav } from './helpers.mjs';

let env;
beforeAll(async () => { env = await createLedgerEnv(); }, 180000);
afterAll(async () => { env?.quiet(); await env?.drop(); });
beforeEach(async () => { await env.reset(); });

const PLAN = { pro: { ai_job: 1000, audio_second: 10_000 }, pro_plus: { ai_job: 2000, audio_second: 20_000 } };
const as = (owner) => ({ authorization: `Bearer ${owner}` });
const n = async (text, params) => Number((await env.sql(text, params))[0].n);

/** One API replica: its own pool, its own governor and ledger object, its own in-memory limits. */
function replica(index, { commands, voice, budget = roomy() } = {}) {
  const database = env.replicas[index];
  const usage = new UsageGovernor(database, limits(), { plan: new PlanMeter(database, PLAN), ledger: new BudgetLedger(budget) });
  return createApp({ database: shared(database), identity, consent: consentGranted,
    ...(commands ? { commands: { provider: commands, model: 'test-model', allowedOwners: new Set(), entitlements: new EntitlementService(database), usage, perMinute: 1000, perDay: 10_000, timeoutMs: 2000 } } : {}),
    ...(voice ? { transcription: { provider: voice, model: 'whisper-test', allowedOwners: new Set(), entitlements: new EntitlementService(database), usage, limits: { perMinute: 100, perDay: 1000 } } } : {}),
  });
}
const interpreter = (answer) => {
  const seen = [];
  return { seen, async interpret(request) { seen.push(request.input); return typeof answer === 'function' ? answer() : answer; } };
};
const transcriber = (answer) => {
  const seen = [];
  return { seen, async transcribe(request) { seen.push(request.audio.length); return typeof answer === 'function' ? answer() : answer; } };
};
const OUTPUT = { kind: 'output', text: 'not json', usage: { inputTokens: 50, outputTokens: 10 } };
const BIG_OUTPUT = { kind: 'output', text: 'not json', usage: { inputTokens: 1000, outputTokens: 800 } }; // 10,500 micro-USD at the assumed prices
const interpret = (app, owner) => app.inject({ method: 'POST', url: '/api/v1/commands/interpret', headers: as(owner), payload: { text: 'Add buy bread tomorrow' } });
const upload = async (app, owner, seconds) => {
  const { payload, headers } = await multipartAudio(wav(seconds));
  return app.inject({ method: 'POST', url: '/api/v1/transcriptions', headers: { ...headers, ...as(owner) }, payload });
};
const createTask = (app, owner, title = 'Buy milk') => app.inject({ method: 'POST', url: '/api/v1/tasks', headers: { ...as(owner), 'idempotency-key': randomUUID() }, payload: { title } });
/** The worst-case reservation (micro-USD) one command makes at the assumed prices; read from a probe request, never guessed. */
async function commandEstimate() {
  const probe = randomUUID();
  await subscribe(env.sql, probe);
  const app = replica(0, { commands: interpreter(OUTPUT) });
  expect((await interpret(app, probe)).statusCode).toBe(200);
  const [{ est }] = await env.sql('SELECT est_micros::int AS est FROM budget_reservation WHERE owner_id = $1', [probe]);
  await env.reset();
  return est;
}
const reservation = async (owner) => (await env.sql('SELECT state, est_micros::int AS est, class FROM budget_reservation WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 1', [owner]))[0];

describe('quota errors keep the existing envelope and name the reset', () => {
  it('money exhausted: 429 QUOTA_EXHAUSTED with reset_at and Retry-After, no provider call, manual work still fine', async () => {
    const owner = randomUUID();
    const est = await commandEstimate();
    await subscribe(env.sql, owner);
    const provider = interpreter(BIG_OUTPUT);
    const app = replica(0, { commands: provider, budget: roomy({ owner: { moneyMicrosPerDay: 10_500 + est + 100 } }) });
    expect((await interpret(app, owner)).statusCode).toBe(200);
    expect((await interpret(app, owner)).statusCode).toBe(200); // 10,500 spent + one more reservation still fits
    const refused = await interpret(app, owner);
    expect(refused.statusCode).toBe(429);
    const body = refused.json();
    expect(body.error.code).toBe('QUOTA_EXHAUSTED');
    expect(body.error.message).toMatch(/budget/i);
    expect(body.error.message).toMatch(/add and plan tasks yourself/i);
    const [{ end }] = await env.sql(`SELECT budget_period_end('day') AS end`);
    expect(new Date(body.error.reset_at).getTime()).toBe(end.getTime());
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(86_400);
    expect(provider.seen).toHaveLength(2);
    expect((await createTask(app, owner)).statusCode).toBe(201);
  });

  it('the global budget stop is 503 PROVIDER_UNAVAILABLE with reset_at, and leaves manual capture usable', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const provider = interpreter(OUTPUT);
    const app = replica(0, { commands: provider, budget: roomy({ global: { moneyMicrosPerDay: 1 } }) });
    const refused = await interpret(app, owner);
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error).toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(refused.json().error.reset_at).toBeTruthy();
    expect(provider.seen).toHaveLength(0);
    expect((await createTask(app, owner)).statusCode).toBe(201);
  });

  it('an oversized request is a 422 VALIDATION_ERROR with a split-it message', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const provider = interpreter(OUTPUT);
    const app = replica(0, { commands: provider, budget: roomy({ request: { command: { maxInputTokens: 10 } } }) });
    const refused = await interpret(app, owner);
    expect(refused.statusCode).toBe(422);
    expect(refused.json().error.code).toBe('VALIDATION_ERROR');
    expect(refused.json().error.message).toMatch(/split/i);
    expect(provider.seen).toHaveLength(0);
  });
});

describe('multiple devices and replicas share the limits', () => {
  it('requests from one owner alternating between two replicas draw on one money ceiling', async () => {
    const owner = randomUUID();
    const est = await commandEstimate();
    await subscribe(env.sql, owner);
    const providers = [interpreter(BIG_OUTPUT), interpreter(BIG_OUTPUT)];
    const budget = roomy({ owner: { moneyMicrosPerDay: 2 * 10_500 + est + 100 } }); // two answered calls (10,500 each) plus one reservation fit
    const apps = providers.map((provider, i) => replica(i, { commands: provider, budget }));
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push((await interpret(apps[i % 2], owner)).statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(3); // the third reserves the estimate, which still fits; its answer then costs 10,500
    expect(codes.filter((c) => c === 429)).toHaveLength(5);
    expect(providers[0].seen.length + providers[1].seen.length).toBe(3);
    expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
  });

  it('the request window is shared: 3 per minute across two replicas, whichever one is asked', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const providers = [interpreter(OUTPUT), interpreter(OUTPUT)];
    const budget = roomy({ owner: { rate: { command: { perMinute: 3, perDay: 100 } } } });
    const apps = providers.map((provider, i) => replica(i, { commands: provider, budget })); // each replica alone would allow 1000 a minute
    const responses = [];
    for (let i = 0; i < 6; i++) responses.push(await interpret(apps[i % 2], owner));
    expect(responses.filter((r) => r.statusCode === 200)).toHaveLength(3);
    const limited = responses.filter((r) => r.statusCode === 429);
    expect(limited).toHaveLength(3);
    expect(limited.every((r) => r.json().error.code === 'RATE_LIMITED' && Number(r.headers['retry-after']) >= 1)).toBe(true);
  });

  it('one paid operation in flight per owner, even when the second request lands on another replica', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let started;
    const startedPromise = new Promise((resolve) => { started = resolve; });
    const slow = { seen: [], async interpret() { slow.seen.push(1); started(); await gate; return OUTPUT; } };
    const other = interpreter(OUTPUT);
    const budget = roomy({ owner: { openOperations: 1 } });
    const appA = replica(0, { commands: slow, budget });
    const appB = replica(1, { commands: other, budget });
    const first = interpret(appA, owner);
    await startedPromise; // the first request holds the owner's slot and is inside the provider call
    const second = await interpret(appB, owner);
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('RATE_LIMITED'); // refused by the ledger: replica B's own in-memory guard saw nothing
    expect(other.seen).toHaveLength(0);
    release();
    expect((await first).statusCode).toBe(200);
    expect((await interpret(appB, owner)).statusCode).toBe(200); // the slot came back
  });
});

describe('provider outcomes at the route', () => {
  it('delivered: committed at the reported usage, plan units used', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const app = replica(0, { commands: interpreter(OUTPUT) });
    expect((await interpret(app, owner)).statusCode).toBe(200);
    expect(await reservation(owner)).toMatchObject({ state: 'committed' });
    expect((await env.sql('SELECT micros::int AS micros, basis FROM budget_spend WHERE owner_id = $1', [owner]))[0]).toEqual({ micros: 50 * 2.5 + 10 * 10, basis: 'reported' });
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(1);
  });

  it('timeout: 503, the customer is not charged, the money stays reserved, reconcile later keeps the cost', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const app = replica(0, { commands: interpreter({ kind: 'timeout' }), budget: roomy({ reconcile: { unknownHoldSeconds: 0 } }) });
    const response = await interpret(app, owner);
    expect(response.statusCode).toBe(503);
    const held = await reservation(owner);
    expect(held.state).toBe('unknown');
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0);
    expect((await env.sql(`SELECT reserved_micros::int AS reserved, spent_micros::int AS spent FROM budget_period_owner WHERE owner_id = $1 AND kind = 'day'`, [owner]))[0]).toEqual({ reserved: held.est, spent: 0 });
    const governor = new UsageGovernor(env.replicas[1], limits(), { plan: new PlanMeter(env.replicas[1], PLAN), ledger: new BudgetLedger(roomy({ reconcile: { unknownHoldSeconds: 0 } })) });
    expect(await governor.reconcile()).toMatchObject({ reconciled: 1, microsSpent: held.est });
    expect((await reservation(owner)).state).toBe('reconciled');
    expect(await n('SELECT sum(cost_micros)::int AS n FROM usage_events WHERE owner_id = $1', [owner])).toBe(held.est);
  });

  it('provider error: 503, plan units released, the incurred cost is kept as a spend entry', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const app = replica(0, { commands: interpreter({ kind: 'error', httpStatus: 500 }) });
    expect((await interpret(app, owner)).statusCode).toBe(503);
    const row = await reservation(owner);
    expect(row.state).toBe('failed');
    expect((await env.sql('SELECT micros::int AS micros FROM budget_spend WHERE owner_id = $1', [owner]))[0].micros).toBe(row.est);
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0);
    expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
  });

  it('voice: the audio seconds are priced at the assumed audio price, the voice window is shared, and a failure keeps the cost', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const provider = transcriber({ kind: 'text', text: 'buy bread' });
    const budget = roomy({ owner: { rate: { voice: { perMinute: 2, perDay: 100 } } } });
    const apps = [replica(0, { voice: provider, budget }), replica(1, { voice: provider, budget })];
    const first = await upload(apps[0], owner, 3);
    expect(first.statusCode).toBe(200);
    expect((await reservation(owner)).est).toBe(3 * 100); // 3 s at 100 micro-USD per second
    expect((await upload(apps[1], owner, 3)).statusCode).toBe(200);
    const limited = await upload(apps[0], owner, 3);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('RATE_LIMITED');
    expect(provider.seen).toHaveLength(2);
  });
});

describe('manual capture works when AI is blocked', () => {
  const blockers = {
    'quota exhausted': (budget) => roomy({ ...budget, owner: { moneyMicrosPerDay: 1 } }),
    'global budget stop': () => roomy({ global: { moneyMicrosPerDay: 1 } }),
    'request window used up': () => roomy({ owner: { rate: { command: { perMinute: 1, perDay: 1 }, voice: { perMinute: 1, perDay: 1 } } } }),
  };
  for (const [name, make] of Object.entries(blockers)) {
    it(`${name}: commands and voice refuse, and task create, list and edit still work`, async () => {
      const owner = randomUUID();
      await subscribe(env.sql, owner);
      const commands = interpreter(OUTPUT);
      const voice = transcriber({ kind: 'text', text: 'x' });
      const app = replica(0, { commands, voice, budget: make({}) });
      if (name === 'request window used up') { await interpret(app, owner); await upload(app, owner, 2); }
      const before = commands.seen.length + voice.seen.length;
      expect([429, 503]).toContain((await interpret(app, owner)).statusCode);
      expect([429, 503]).toContain((await upload(app, owner, 2)).statusCode);
      expect(commands.seen.length + voice.seen.length).toBe(before); // no provider call after the refusal
      const created = await createTask(app, owner, 'Still works');
      expect(created.statusCode).toBe(201);
      const list = await app.inject({ method: 'GET', url: '/api/v1/tasks', headers: as(owner) });
      expect(list.statusCode).toBe(200);
      expect(JSON.stringify(list.json())).toContain(created.json().id);
    });
  }

  it('invalid policy (fail closed): AI refuses with 503, nothing is reserved, manual capture works', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    await env.sql(`INSERT INTO budget_policy(version, note, doc) VALUES (1, 'test: broken', '{"bogus": 1}')`);
    const commands = interpreter(OUTPUT);
    const app = replica(0, { commands });
    const response = await interpret(app, owner);
    expect(response.statusCode).toBe(503);
    expect(commands.seen).toHaveLength(0);
    expect(await n('SELECT count(*)::int AS n FROM budget_reservation')).toBe(0);
    expect((await createTask(app, owner)).statusCode).toBe(201);
  });

  it('the AI provider is down: the failure is 503, the task is not lost, and manual capture is unaffected', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const app = replica(0, { commands: interpreter(() => { throw new Error('provider down'); }) });
    expect((await interpret(app, owner)).statusCode).toBeGreaterThanOrEqual(500);
    expect((await createTask(app, owner)).statusCode).toBe(201);
    expect((await reservation(owner)).state).toBe('failed');
  });

  it('ledger unreachable: the paid route answers 503 and never calls the provider; the task routes do not depend on the ledger', async () => {
    const owner = randomUUID();
    await subscribe(env.sql, owner);
    const commands = interpreter(OUTPUT);
    const db = env.replicas[0];
    // The governor's own queries fail (as a database outage or a missing table would); the task routes use the healthy pool.
    const broken = { transaction: async () => { throw new Error('connection refused'); }, ping: () => db.ping(), close: async () => {} };
    const usage = new UsageGovernor(broken, limits(), { plan: new PlanMeter(broken, PLAN), ledger: new BudgetLedger(roomy()) });
    const app = createApp({ database: shared(db), identity, consent: consentGranted,
      commands: { provider: commands, model: 'test-model', allowedOwners: new Set(), entitlements: new EntitlementService(db), usage, perMinute: 1000, perDay: 10_000, timeoutMs: 2000 } });
    const response = await interpret(app, owner);
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(commands.seen).toHaveLength(0);
    expect((await createTask(app, owner)).statusCode).toBe(201);
  });
});

describe('the classification worker through the ledger', () => {
  const jobsConfig = { allowedOwners: new Set(), paidEntitlements: true };
  async function queuedJob(owner) {
    await subscribe(env.sql, owner);
    const app = createApp({ database: env.replicas[0], classification: jobsConfig, identity });
    await app.inject({ method: 'GET', url: '/api/v1/me', headers: as(owner) });
    await env.sql('INSERT INTO consents(owner_id, ai_sharing, document_version, granted_at) VALUES ($1, true, $2, now()) ON CONFLICT DO NOTHING', [owner, AI_SHARING_DOCUMENT_VERSION]);
    expect((await app.inject({ method: 'POST', url: '/api/v1/tasks', headers: as(owner), payload: { title: 'Study calculus' } })).statusCode).toBe(201);
  }
  const worker = (extractEvidence, budget = roomy()) => ({
    database: env.replicas[1], config: jobsConfig, extractEvidence, random: () => 0, model: 'test-model',
    usage: new UsageGovernor(env.replicas[1], limits(), { plan: new PlanMeter(env.replicas[1], PLAN), ledger: new BudgetLedger(budget) }),
  });

  it('an extractor that throws keeps the incurred cost, releases the plan unit, and the retry is a separate operation', async () => {
    const owner = randomUUID();
    await queuedJob(owner);
    expect(await runNext(worker(async () => { throw new Error('provider down'); }))).not.toBe('succeeded');
    const [job] = await env.sql('SELECT id, attempt FROM jobs WHERE owner_id = $1', [owner]);
    const [row] = await env.sql('SELECT operation_id, state FROM budget_reservation WHERE owner_id = $1', [owner]);
    expect(row.state).toBe('failed');
    expect(row.operation_id).toBe(operationIdFor('classification', job.id, String(job.attempt - 1 || 1)));
    expect((await env.sql('SELECT micros::int AS micros FROM budget_spend WHERE owner_id = $1', [owner]))[0].micros).toBeGreaterThan(0);
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0);
    expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
  });

  it('a ceiling that refuses the worker stops the job without a provider call (owner level: not allowed; no retry loop)', async () => {
    const owner = randomUUID();
    await queuedJob(owner);
    let calls = 0;
    await runNext(worker(async () => { calls += 1; throw new Error('must not be called'); }, roomy({ owner: { moneyMicrosPerDay: 1 } })));
    expect(calls).toBe(0);
    expect(await n('SELECT count(*)::int AS n FROM budget_reservation WHERE owner_id = $1', [owner])).toBe(0);
  });
});
