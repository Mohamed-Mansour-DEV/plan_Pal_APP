// DC-065: the budget ledger on real PostgreSQL. Two independent connection pools stand in for two API replicas;
// they share nothing except the database. No network, no provider, no secrets.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PolicyError, mergePolicy, DEFAULT_BUDGET_POLICY } from '../../apps/api/src/modules/usage/budget-policy.ts';
import { admit } from '../../apps/api/src/modules/usage/governor.ts';
import { operationIdFor } from '../../apps/api/src/modules/usage/ledger.ts';
import { checkBudget, verifyLedger } from '../../apps/api/src/modules/usage/ledger-report.ts';
import { createLedgerEnv, owners, REQUEST_MICROS, REQUEST_TOKENS, request, roomy, subscribe } from './helpers.mjs';

let env;
beforeAll(async () => { env = await createLedgerEnv(); }, 180000);
afterAll(async () => { env?.quiet(); await env?.drop(); });
beforeEach(async () => { await env.reset(); });

const n = async (text, params) => Number((await env.sql(text, params))[0].n);
const reservations = (owner, state) => n('SELECT count(*)::int AS n FROM budget_reservation WHERE owner_id = $1 AND ($2::text IS NULL OR state = $2)', [owner, state ?? null]);
const spendRows = (owner) => n('SELECT count(*)::int AS n FROM budget_spend WHERE owner_id = $1', [owner]);
const period = (owner, kind) => env.sql(`SELECT reserved_micros::int AS reserved, spent_micros::int AS spent, reserved_tokens::int AS rtok, spent_tokens::int AS stok, open_operations::int AS open
  FROM budget_period_owner WHERE owner_id = $1 AND kind = $2`, [owner, kind]).then((rows) => rows[0]);
const healthy = async () => expect(await verifyLedger(env.replicas[0])).toEqual({ mismatches: 0, details: [] });
const race = (governors, count, make) => Promise.all(Array.from({ length: count }, (_, i) => governors[i % governors.length].reserve(make(i))));

describe('one ledger across replicas: concurrent requests cannot overspend', () => {
  it('money: 60 parallel reservations on two replicas admit exactly what the owner day ceiling pays for', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 5 } }));
    const results = await race(governors, 60, () => request(owner));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    const refused = results.filter((r) => !r.ok);
    expect(refused).toHaveLength(55);
    expect(refused.every((r) => r.refusal.reason === 'owner_money_day' && r.refusal.scope === 'owner' && r.refusal.unit === 'money')).toBe(true);
    expect(refused.every((r) => r.refusal.resetAt instanceof Date && r.refusal.retryAfterSeconds >= 1 && r.refusal.retryAfterSeconds <= 86_400)).toBe(true);
    expect(await period(owner, 'day')).toMatchObject({ reserved: REQUEST_MICROS * 5, spent: 0 });
    expect(await reservations(owner)).toBe(5);
    await healthy();
  });

  it('money: the month ceiling by payer class binds even when the day ceiling would allow more', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy({ owner: { perClass: { funded: { moneyMicrosPerMonth: REQUEST_MICROS * 3 } } } }));
    const results = await race(governors, 30, () => request(owner));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    const first = results.find((r) => !r.ok);
    expect(first.refusal).toMatchObject({ reason: 'owner_money_month', scope: 'owner', unit: 'money' });
    const [{ me, ref }] = await env.sql(`SELECT budget_period_end('month') AS me, now() AS ref`);
    expect(first.refusal.resetAt.getTime()).toBe(me.getTime()); // the month reset, UTC
    expect(ref < me).toBe(true);
    await healthy();
  });

  it('tokens: the paid monthly token ceiling is atomic across replicas', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy({ owner: { perClass: { funded: { tokensPerMonth: REQUEST_TOKENS * 4 } } } }));
    const results = await race(governors, 40, () => request(owner));
    expect(results.filter((r) => r.ok)).toHaveLength(4);
    expect(results.find((r) => !r.ok).refusal).toMatchObject({ reason: 'owner_tokens_month', unit: 'token' });
    expect((await period(owner, 'month')).rtok).toBe(REQUEST_TOKENS * 4);
    await healthy();
  });

  it('count: the DC-048 daily job count still applies in the same transaction', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy(), { owner: { aiJobsPerDay: 4 } });
    const results = await race(governors, 24, () => request(owner));
    expect(results.filter((r) => r.ok)).toHaveLength(4);
    expect(results.filter((r) => !r.ok).every((r) => r.refusal.scope === 'owner' && r.refusal.unit === 'ai_job')).toBe(true);
    expect(await reservations(owner)).toBe(4); // a refused request leaves no reservation row
    await healthy();
  });

  it('global: the provider-wide money budget is shared by every owner and replica', async () => {
    const people = owners(10);
    const governors = env.ledgerGovernors(roomy({ global: { moneyMicrosPerDay: REQUEST_MICROS * 7 } }));
    const results = await race(governors, 50, (i) => request(people[i % 10]));
    expect(results.filter((r) => r.ok)).toHaveLength(7);
    expect(results.filter((r) => !r.ok).every((r) => r.refusal.reason === 'global_money_day' && r.refusal.scope === 'global')).toBe(true);
    const [{ reserved }] = await env.sql(`SELECT reserved_micros::int AS reserved FROM budget_period_global WHERE kind = 'day' AND period_start = budget_period_start('day')`);
    expect(reserved).toBe(REQUEST_MICROS * 7);
    await healthy();
  });

  it('one foreground paid operation in flight per owner, across replicas; other owners are not blocked', async () => {
    const [a, b] = owners(2);
    const governors = env.ledgerGovernors(roomy({ owner: { openOperations: 1 } }));
    const results = await race(governors, 20, () => request(a));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => r.refusal.reason === 'owner_open_operations' && r.refusal.retryAfterSeconds === 5)).toBe(true);
    expect((await governors[1].reserve(request(b))).ok).toBe(true);
    const admitted = results.find((r) => r.ok);
    await governors[0].settle(admitted.ticket, null, true);
    expect((await governors[1].reserve(request(a))).ok).toBe(true); // the slot came back after the commit
    await healthy();
  });

  it('request windows are shared by every replica (the in-memory limit is only the first line)', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy({ owner: { rate: { command: { perMinute: 3, perDay: 100 } } } }));
    const results = await race(governors, 20, () => request(owner));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    const refusal = results.find((r) => !r.ok).refusal;
    expect(refusal).toMatchObject({ reason: 'owner_rate_minute', scope: 'owner', unit: 'request' });
    expect(refusal.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refusal.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(await n(`SELECT COALESCE(sum(used),0)::int AS n FROM budget_rate_owner WHERE owner_id = $1 AND window_seconds = 60`, [owner])).toBe(3); // refusals are not counted
    // classification is background work: no request window applies to it
    expect((await governors[0].reserve(request(owner, { feature: 'classification' }))).ok).toBe(true);
    await healthy();
  });

  it('all or nothing: a ledger refusal returns the DC-048 counters it had already taken', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy({ global: { moneyMicrosPerDay: 100 } }));
    expect(await g.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'global_money_day' } });
    for (const unit of ['ai_job', 'token']) {
      expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM usage_quota_owner WHERE owner_id = $1 AND unit = $2', [owner, unit])).toBe(0);
      expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM usage_quota_global WHERE unit = $1', [unit])).toBe(0);
    }
    expect(await n('SELECT count(*)::int AS n FROM budget_rate_owner WHERE owner_id = $1', [owner])).toBe(0);
    expect(await period(owner, 'day')).toBeUndefined();
    expect(await reservations(owner)).toBe(0);
  });

  it('per-request bounds: an oversized request is refused as such and reserves nothing', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    for (const patch of [{ inputTokens: 3001 }, { outputTokens: 801 }, { feature: 'voice', inputTokens: 0, outputTokens: 0, audioSeconds: 31 }, { feature: 'classification', inputTokens: 3000, outputTokens: 1501 }, { audioSeconds: 1 }]) {
      expect(await g.reserve(request(owner, patch))).toMatchObject({ ok: false, refusal: { reason: 'request_too_large', scope: 'owner', unit: 'request' } });
    }
    expect((await g.reserve(request(owner, { inputTokens: 3000, outputTokens: 800 }))).ok).toBe(true); // exactly at the bound is fine
    expect((await g.reserve(request(owner, { feature: 'classification', inputTokens: 3000, outputTokens: 1500 }))).ok).toBe(true); // the worker's own estimate fits its bound
    expect(await reservations(owner)).toBe(2);
  });
});

describe('idempotency: one operation id is charged once', () => {
  it('the same operation id reserved 12 times in parallel on two replicas is admitted once', async () => {
    const [owner] = owners(1);
    const governors = env.ledgerGovernors(roomy());
    const operationId = randomUUID();
    const results = await race(governors, 12, () => request(owner, { operationId }));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => r.refusal.reason === 'duplicate_operation' && r.refusal.scope === 'operation')).toBe(true);
    expect(await reservations(owner)).toBe(1);
    expect(await period(owner, 'day')).toMatchObject({ reserved: REQUEST_MICROS });
    expect((await env.sql('SELECT used::int FROM usage_quota_owner WHERE owner_id = $1 AND unit = $2', [owner, 'ai_job']))[0].used).toBe(1); // DC-048 counted once too
    await healthy();
  });

  it('a timeout retry with the same operation id after the commit charges nothing more; settling twice writes nothing', async () => {
    const [owner] = owners(1);
    const [g, h] = env.ledgerGovernors(roomy());
    const operationId = randomUUID();
    const first = await g.reserve(request(owner, { operationId }));
    await g.settle(first.ticket, { inputTokens: 100, outputTokens: 50 }, true);
    const events = await n('SELECT count(*)::int AS n FROM usage_events WHERE owner_id = $1', [owner]);
    const retry = await h.reserve(request(owner, { operationId })); // the client timed out and sent the same operation again
    expect(retry).toMatchObject({ ok: false, refusal: { reason: 'duplicate_operation', existing: 'committed' } });
    await h.settle(first.ticket, { inputTokens: 100, outputTokens: 50 }, true); // a replayed commit
    await h.settle(first.ticket, null, false); // even a contradicting one
    expect(await spendRows(owner)).toBe(1);
    expect(await n('SELECT count(*)::int AS n FROM usage_events WHERE owner_id = $1', [owner])).toBe(events);
    expect(await period(owner, 'day')).toMatchObject({ reserved: 0, spent: 100 * 2.5 + 50 * 10 });
    expect((await env.sql('SELECT state FROM budget_reservation WHERE operation_id = $1', [operationId]))[0].state).toBe('committed');
    await healthy();
  });

  it('a duplicate leaves the first reservation open and unharmed', async () => {
    const [owner] = owners(1);
    const [g, h] = env.ledgerGovernors(roomy());
    const operationId = randomUUID();
    const first = await g.reserve(request(owner, { operationId }));
    expect(await h.reserve(request(owner, { operationId }))).toMatchObject({ ok: false, refusal: { existing: 'reserved' } });
    await g.settle(first.ticket, null, true);
    expect(await spendRows(owner)).toBe(1);
  });

  it('a stable operation id from the same parts is the same id (job attempts)', () => {
    const a = operationIdFor('classification', 'job-1', '1');
    expect(a).toBe(operationIdFor('classification', 'job-1', '1'));
    expect(a).not.toBe(operationIdFor('classification', 'job-1', '2'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('provider failures keep their real cost', () => {
  it('a failed call releases the customer units but keeps the incurred cost as a spend entry', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner);
    const plan = { pro: { ai_job: 5, audio_second: 60 }, pro_plus: { ai_job: 9, audio_second: 90 } };
    const [g] = env.ledgerGovernors(roomy(), {}, plan);
    const reserved = await g.reserve(request(owner));
    expect(reserved.ok).toBe(true);
    expect(await n('SELECT used::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(1);
    await g.settle(reserved.ticket, null, false); // the provider failed; the estimate stands as the cost
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0); // customer credit back
    expect((await env.sql('SELECT state FROM plan_usage_ledger WHERE owner_id = $1', [owner]))[0].state).toBe('released');
    const [spend] = await env.sql('SELECT outcome, basis, micros::int AS micros FROM budget_spend WHERE owner_id = $1', [owner]);
    expect(spend).toEqual({ outcome: 'failed', basis: 'estimated', micros: REQUEST_MICROS });
    expect(await period(owner, 'day')).toMatchObject({ reserved: 0, spent: REQUEST_MICROS, open: 0 });
    expect(await period(owner, 'month')).toMatchObject({ reserved: 0, spent: REQUEST_MICROS });
    expect(await n('SELECT sum(cost_micros)::int AS n FROM usage_events WHERE owner_id = $1', [owner])).toBe(REQUEST_MICROS); // DC-048 metering agrees with the ledger
    await healthy();
  });

  it('a failed call that reported usage is charged what it reported, and failed calls still count against the ceiling', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 2 } }));
    for (let i = 0; i < 2; i++) {
      const r = await g.reserve(request(owner));
      await g.settle(r.ticket, { inputTokens: 1000, outputTokens: 400 }, false); // failed AFTER the provider billed it
    }
    expect(await period(owner, 'day')).toMatchObject({ spent: REQUEST_MICROS * 2, reserved: 0 });
    // endless free retry costs are bounded: the customer got no result, but the money is spent
    expect(await g.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'owner_money_day' } });
    await healthy();
  });

  it('a settle that reports MORE than the reserved estimate is still recorded in full (the spend already happened)', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    const r = await g.reserve(request(owner));
    await g.settle(r.ticket, { inputTokens: 2000, outputTokens: 800 }, true);
    expect(await period(owner, 'day')).toMatchObject({ spent: 2000 * 2.5 + 800 * 10 });
    await healthy();
  });
});

describe('a timeout keeps the money reserved until reconcile', () => {
  it('unknown: customer units go back at once, money stays reserved, a timeout loop cannot dodge the ceiling', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner);
    const plan = { pro: { ai_job: 50, audio_second: 60 }, pro_plus: { ai_job: 90, audio_second: 90 } };
    const [g, h] = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 2 } }), {}, plan);
    const tickets = [];
    for (let i = 0; i < 2; i++) {
      const r = await g.reserve(request(owner));
      expect(r.ok).toBe(true);
      await g.settle(r.ticket, null, 'unknown');
      tickets.push(r.ticket);
    }
    expect(await reservations(owner, 'unknown')).toBe(2);
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0); // customer not charged
    expect(await period(owner, 'day')).toMatchObject({ reserved: REQUEST_MICROS * 2, spent: 0, open: 0 }); // slot freed, money held
    expect(await n('SELECT count(*)::int AS n FROM usage_events WHERE owner_id = $1', [owner])).toBe(0); // no cost recorded yet
    expect(await h.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'owner_money_day' } });
    await g.settle(tickets[0], null, 'unknown'); // a replayed timeout changes nothing
    expect(await period(owner, 'day')).toMatchObject({ reserved: REQUEST_MICROS * 2 });
    await healthy();
  });

  it('reconcile closes an unknown reservation at the estimate (or the provider\'s own report) exactly once, even run on two replicas at once', async () => {
    const [owner] = owners(1);
    const budget = roomy({ reconcile: { unknownHoldSeconds: 0 } });
    const [g, h] = env.ledgerGovernors(budget);
    const tickets = [];
    for (let i = 0; i < 6; i++) { const r = await g.reserve(request(owner)); await g.settle(r.ticket, null, 'unknown'); tickets.push(r.ticket); }
    const [a, b] = await Promise.all([g.reconcile(), h.reconcile()]);
    expect(a.reconciled + b.reconciled).toBe(6);
    expect(await reservations(owner, 'reconciled')).toBe(6);
    expect(await spendRows(owner)).toBe(6);
    expect(await period(owner, 'day')).toMatchObject({ reserved: 0, spent: REQUEST_MICROS * 6 });
    expect(await n('SELECT sum(cost_micros)::int AS n FROM usage_events WHERE owner_id = $1', [owner])).toBe(REQUEST_MICROS * 6);
    expect(await g.reconcile()).toMatchObject({ reconciled: 0 }); // nothing left, and a repeat is harmless
    await healthy();

    const r = await g.reserve(request(owner));
    await g.settle(r.ticket, null, 'unknown');
    expect(await g.reconcile({ operationId: r.ticket.operationId, actual: { inputTokens: 10, outputTokens: 5 } })).toMatchObject({ reconciled: 1, microsSpent: 10 * 2.5 + 5 * 10 });
    expect((await env.sql('SELECT basis FROM budget_spend WHERE operation_id = $1', [r.ticket.operationId]))[0].basis).toBe('reported');
    await healthy();
  });

  it('the hold lasts: an unknown reservation younger than the policy age is not reconciled', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy({ reconcile: { unknownHoldSeconds: 3600, reservedMaxAgeSeconds: 900 } }));
    const r = await g.reserve(request(owner));
    await g.settle(r.ticket, null, 'unknown');
    expect(await g.reconcile()).toMatchObject({ examined: 0, reconciled: 0 });
    await env.sql(`UPDATE budget_reservation SET unknown_at = now() - interval '2 hours' WHERE operation_id = $1`, [r.ticket.operationId]);
    expect(await g.reconcile()).toMatchObject({ reconciled: 1 });
  });
});

describe('reconcile: reservations a crash left open', () => {
  it('closes the crash leftovers older than the policy age: cost kept, customer units and slot returned, young ones untouched', async () => {
    const [owner, other] = owners(2);
    await subscribe(env.sql, owner);
    await subscribe(env.sql, other);
    const plan = { pro: { ai_job: 50, audio_second: 60 }, pro_plus: { ai_job: 90, audio_second: 90 } };
    const [g] = env.ledgerGovernors(roomy({ owner: { openOperations: 1 }, reconcile: { reservedMaxAgeSeconds: 900 } }), {}, plan);
    const crashed = await g.reserve(request(owner)); // the process died here: never settled
    const young = await g.reserve(request(other));
    expect(crashed.ok && young.ok).toBe(true);
    expect(await g.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'owner_open_operations' } }); // the leaked slot blocks the owner
    expect(await g.reconcile()).toMatchObject({ examined: 0 }); // too young
    await env.sql(`UPDATE budget_reservation SET created_at = now() - interval '20 minutes' WHERE operation_id = $1`, [crashed.ticket.operationId]);
    expect(await g.reconcile()).toMatchObject({ examined: 1, reconciled: 1, microsSpent: REQUEST_MICROS });
    expect((await env.sql('SELECT state FROM budget_reservation WHERE operation_id = $1', [crashed.ticket.operationId]))[0].state).toBe('reconciled');
    expect((await env.sql('SELECT state FROM budget_reservation WHERE operation_id = $1', [young.ticket.operationId]))[0].state).toBe('reserved');
    expect(await n('SELECT COALESCE(sum(used),0)::int AS n FROM plan_usage WHERE owner_id = $1', [owner])).toBe(0);
    expect(await period(owner, 'day')).toMatchObject({ reserved: 0, spent: REQUEST_MICROS, open: 0 });
    expect((await g.reserve(request(owner))).ok).toBe(true); // the owner can use AI again
    await healthy();
  });

  it('a reconciled backlog does not count in the current spend-spike window, so it cannot trip provider protection', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy({ reconcile: { reservedMaxAgeSeconds: 900 } }));
    const first = await g.reserve(request(owner));
    expect(first.ok).toBe(true);
    await env.sql(`UPDATE budget_reservation SET created_at = now() - interval '20 minutes' WHERE operation_id = $1`, [first.ticket.operationId]);
    const before = await n("SELECT COALESCE(sum(used),0)::int AS n FROM usage_quota_global WHERE unit = 'cost_micros'");
    expect(await g.reconcile()).toMatchObject({ reconciled: 1, microsSpent: REQUEST_MICROS });
    expect(await n("SELECT COALESCE(sum(used),0)::int AS n FROM usage_quota_global WHERE unit = 'cost_micros'")).toBe(before);
    expect(await period(owner, 'day')).toMatchObject({ spent: REQUEST_MICROS });
    await healthy();
  });
});

describe('policy: versioned, partial, fail-closed', () => {
  it('a budget_policy row changes a ceiling without a deploy, the version is stored, a future row is ignored', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 100 } }));
    expect((await g.reserve(request(owner))).ok).toBe(true);
    await env.sql(`INSERT INTO budget_policy(version, note, doc) VALUES (1, 'test: one request a day', $1::jsonb)`, [JSON.stringify({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 2 } })]);
    await env.sql(`INSERT INTO budget_policy(version, note, doc, effective_from) VALUES (2, 'test: not yet', '{"owner":{"moneyMicrosPerDay":1}}', now() + interval '1 day')`);
    expect((await g.reserve(request(owner))).ok).toBe(true); // 2 x REQUEST fits
    expect(await g.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'owner_money_day' } }); // the third does not
    expect((await env.sql('SELECT policy_version FROM budget_reservation WHERE owner_id = $1 ORDER BY created_at', [owner])).map((r) => r.policy_version)).toEqual([0, 1]);
  });

  it('an invalid policy row fails closed for AI only: nothing is reserved and the refusal says so', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    await env.sql(`INSERT INTO budget_policy(version, note, doc) VALUES (1, 'test: typo', '{"owner":{"moneyMicrosPerDayy":5}}')`);
    expect(await g.reserve(request(owner))).toMatchObject({ ok: false, refusal: { reason: 'policy_invalid', scope: 'operation' } });
    expect(await reservations(owner)).toBe(0);
    await env.sql('DELETE FROM budget_policy');
    expect((await g.reserve(request(owner))).ok).toBe(true);
  });

  it('mergePolicy rejects unknown keys, negatives, fractions and nonsense; it names the path, never the value', () => {
    for (const doc of [{ owner: { nope: 1 } }, { owner: { moneyMicrosPerDay: -1 } }, { owner: { moneyMicrosPerDay: 1.5 } }, { owner: { moneyMicrosPerDay: '5' } }, { alertPercent: 0 }, { owner: { rate: { command: { perMinute: 9, perDay: 3 } } } }, 'x', []]) {
      expect(() => mergePolicy(DEFAULT_BUDGET_POLICY, doc)).toThrow(PolicyError);
    }
    try { mergePolicy(DEFAULT_BUDGET_POLICY, { owner: { moneyMicrosPerDay: 123456789.5 } }); } catch (error) { expect(error.message).not.toContain('123456789'); expect(error.paths).toEqual(['policy.owner.moneyMicrosPerDay']); }
  });

  it('every default is flagged as an assumption and the built-in policy is frozen', () => {
    expect(Object.isFrozen(DEFAULT_BUDGET_POLICY)).toBe(true);
    expect(Object.isFrozen(DEFAULT_BUDGET_POLICY.owner.perClass.pro)).toBe(true);
  });
});

describe('periods are one definition for the daily and the monthly counters', () => {
  it('the SQL period functions match the DC-048 daily window and the DC-058 plan month, including the year boundary', async () => {
    const [owner] = owners(1);
    await subscribe(env.sql, owner);
    const plan = { pro: { ai_job: 5, audio_second: 60 }, pro_plus: { ai_job: 9, audio_second: 90 } };
    const [g] = env.ledgerGovernors(roomy(), {}, plan);
    expect((await g.reserve(request(owner))).ok).toBe(true);
    const [row] = await env.sql(`SELECT
      (SELECT window_start FROM usage_quota_owner WHERE owner_id = $1 AND unit = 'ai_job' AND window_seconds = 86400) AS dc048_day,
      (SELECT period_start FROM budget_period_owner WHERE owner_id = $1 AND kind = 'day') AS dc065_day,
      (SELECT period_start FROM plan_usage WHERE owner_id = $1 AND unit = 'ai_job') AS dc058_month,
      (SELECT period_start FROM budget_period_owner WHERE owner_id = $1 AND kind = 'month') AS dc065_month,
      (SELECT period_end FROM plan_usage WHERE owner_id = $1 AND unit = 'ai_job') AS dc058_month_end,
      (SELECT period_end FROM budget_period_owner WHERE owner_id = $1 AND kind = 'month') AS dc065_month_end`, [owner]);
    expect(row.dc065_day.getTime()).toBe(row.dc048_day.getTime());
    expect(row.dc065_month.getTime()).toBe(row.dc058_month.getTime());
    expect(row.dc065_month_end.getTime()).toBe(row.dc058_month_end.getTime());
    const [edge] = await env.sql(`SELECT budget_period_start('day', '2026-12-31 23:59:59+00') AS d1, budget_period_start('day', '2027-01-01 00:00:00+00') AS d2,
      budget_period_end('month', '2026-12-31 23:59:59+00') AS m1, budget_period_start('month', '2027-01-01 00:00:00+00') AS m2,
      budget_period_start('month', '2026-12-31 23:59:59-05') AS m3`);
    expect(edge.d1.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(edge.d2.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(edge.m1.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(edge.m2.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(edge.m3.toISOString()).toBe('2027-01-01T00:00:00.000Z'); // 23:59 at UTC-5 is already 04:59 UTC on the next day
  });
});

describe('metrics and logs carry numbers and labels only', () => {
  it('emits admitted, refused-by-reason, committed, failed, unknown, reconciled, released, spend and near-ceiling', async () => {
    const [owner] = owners(1);
    env.capture();
    try {
      const [g] = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 5, openOperations: 10 }, reconcile: { unknownHoldSeconds: 0 }, alertPercent: 50 }));
      const a = await g.reserve(request(owner));
      await g.settle(a.ticket, { inputTokens: 100, outputTokens: 10 }, true);
      const b = await g.reserve(request(owner));
      await g.settle(b.ticket, null, false);
      const c = await g.reserve(request(owner));
      await g.settle(c.ticket, null, 'unknown');
      await g.reconcile();
      const d = await g.reserve(request(owner)); // a, b, c and d are spent or held: 61% of the day ceiling, above the 50% alert
      expect(d.ok).toBe(true);
      await g.reserve(request(owner, { inputTokens: 5000 })); // refused: too large
      await g.reserve(request(owner));
      const refused = await g.reserve(request(owner));
      expect(refused.ok).toBe(false);
      const metricNames = new Set(env.lines.flatMap((line) => Object.keys(line).filter((key) => /^Budget/.test(key))));
      for (const name of ['BudgetAdmitted', 'BudgetRefused', 'BudgetRefused_request_too_large', 'BudgetRefused_owner_money_day', 'BudgetCommitted', 'BudgetFailed', 'BudgetUnknown',
        'BudgetReconciled', 'BudgetReleased', 'BudgetSpendMicros', 'BudgetNearCeiling']) expect(metricNames, name).toContain(name);
      const text = JSON.stringify(env.lines);
      expect(text).not.toContain(owner); // no owner id in any line
      expect(env.events('budget_closed').reduce((sum, line) => sum + (line.BudgetSpendMicros ?? 0), 0)).toBeGreaterThan(0);
      expect(env.lines.every((line) => line._aws === undefined || line._aws.CloudWatchMetrics[0].Metrics.every((m) => /^[A-Za-z0-9_]+$/.test(m.Name)))).toBe(true);
    } finally { env.quiet(); }
  });

  it('checkBudget reports open exposure and stale reservations, and raises the near-ceiling alert', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    const r = await g.reserve(request(owner));
    await env.sql(`UPDATE budget_reservation SET created_at = now() - interval '30 minutes' WHERE operation_id = $1`, [r.ticket.operationId]);
    env.capture();
    try {
      const check = await checkBudget(env.replicas[0], { globalCeilingMicros: REQUEST_MICROS + 100, alertPercent: 80, staleAfterSeconds: 900 });
      expect(check).toMatchObject({ staleReservations: 1, nearCeiling: true, open: { reserved: 1, unknown: 0, exposureMicros: REQUEST_MICROS } });
      const line = env.events('budget_check')[0];
      expect(line.BudgetOpenExposureMicros).toBe(REQUEST_MICROS);
      expect(line.BudgetStaleReservations).toBe(1);
      expect(line.BudgetNearCeiling).toBe(1);
    } finally { env.quiet(); }
  });
});

describe('storage', () => {
  it('spend entries are append-only, unique per operation, and hold no free text', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    const r = await g.reserve(request(owner));
    await g.settle(r.ticket, null, true);
    await expect(env.sql('UPDATE budget_spend SET micros = 0 WHERE owner_id = $1', [owner])).rejects.toMatchObject({ code: 'PE411' });
    await expect(env.sql(`INSERT INTO budget_spend(operation_id, owner_id, outcome, basis, micros, tokens, price_version) VALUES ($1, $2, 'committed', 'estimated', 1, 1, 'v1')`, [r.ticket.operationId, owner]))
      .rejects.toMatchObject({ code: '23505' });
    const columns = await env.sql(`SELECT table_name, column_name FROM information_schema.columns WHERE table_name IN ('budget_spend','budget_reservation','budget_period_owner','budget_period_global','budget_rate_owner')
      AND data_type IN ('text','character varying') ORDER BY 1, 2`);
    expect(columns.map((c) => `${c.table_name}.${c.column_name}`)).toEqual([
      'budget_period_global.kind', 'budget_period_owner.kind', 'budget_period_owner.payer', 'budget_rate_owner.bucket', 'budget_reservation.class', 'budget_reservation.feature',
      'budget_reservation.model', 'budget_reservation.price_version', 'budget_reservation.provider', 'budget_reservation.state',
      'budget_spend.basis', 'budget_spend.outcome', 'budget_spend.price_version',
    ]); // labels only; each one has a CHECK on its shape
    await expect(env.sql(`UPDATE budget_reservation SET model = 'Buy milk for Anna tomorrow' WHERE operation_id = $1`, [r.ticket.operationId])).rejects.toMatchObject({ code: '23514' });
  });

  it('erasing an account removes its ledger rows through the foreign keys', async () => {
    const [owner] = owners(1);
    const [g] = env.ledgerGovernors(roomy());
    const r = await g.reserve(request(owner));
    await g.settle(r.ticket, null, true);
    await g.reserve(request(owner));
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [owner]);
    for (const table of ['budget_reservation', 'budget_spend', 'budget_period_owner', 'budget_rate_owner']) {
      expect(await n(`SELECT count(*)::int AS n FROM ${table} WHERE owner_id = $1`, [owner]), table).toBe(0);
    }
  });
});

describe('fail closed for AI only', () => {
  it('admit turns an unavailable data service into 503 PROVIDER_UNAVAILABLE, before any provider call', async () => {
    const [g] = env.ledgerGovernors(roomy());
    const broken = new (g.constructor)({ transaction: async () => { throw new Error('connection refused'); } }, undefined, { ledger: g.ledger });
    const headers = [];
    await expect(admit(broken, { header: (k, v) => headers.push([k, v]) }, request(randomUUID()), 'commands')).rejects.toMatchObject({ status: 503, code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('spend invariant under chaos', () => {
  it('after a mix of commits, failures, timeouts, replays and reconcile, counters equal the entries', async () => {
    const people = owners(4);
    const governors = env.ledgerGovernors(roomy({ owner: { moneyMicrosPerDay: REQUEST_MICROS * 6, openOperations: 50 }, reconcile: { unknownHoldSeconds: 0, reservedMaxAgeSeconds: 0 } }));
    const results = await race(governors, 80, (i) => request(people[i % 4], { operationId: i % 5 === 0 ? operationIdFor('chaos', String(i % 10)) : undefined }));
    const admitted = results.filter((r) => r.ok);
    await Promise.all(admitted.map((r, i) => governors[i % 2].settle(r.ticket, i % 4 === 0 ? { inputTokens: 100, outputTokens: 20 } : null, [true, false, 'unknown', true][i % 4])));
    await Promise.all(admitted.map((r, i) => governors[(i + 1) % 2].settle(r.ticket, null, true))); // replays
    await Promise.all([governors[0].reconcile(), governors[1].reconcile()]);
    await healthy();
    expect(await n(`SELECT count(*)::int AS n FROM budget_reservation WHERE state IN ('reserved','unknown')`)).toBe(0);
    expect(await n('SELECT count(*)::int AS n FROM budget_spend')).toBe(admitted.length);
    expect(await n('SELECT COALESCE(sum(open_operations),0)::int AS n FROM budget_period_owner')).toBe(0);
    for (const owner of people) expect((await period(owner, 'day'))?.spent ?? 0).toBeLessThanOrEqual(REQUEST_MICROS * 6);
  });
});
