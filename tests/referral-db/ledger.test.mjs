// DC-059: the qualified referral ledger on real PostgreSQL. Two independent pools stand in for two API replicas.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { referralDiscountPercent } from '../../apps/api/src/modules/referral/policy.ts';
import { createEnv, days, ref, T0 } from './helpers.mjs';

let env;
beforeAll(async () => { env = await createEnv(); }, 180000);
afterAll(async () => { await env?.drop(); });
const [a, b] = [0, 1].map(i => () => env.ledgers[i]);
const standing = owner => env.ledgers[0].standing(owner);
const credit = owner => env.sql('SELECT kind, qualified_after, discount_percent_after, reason FROM referral_credit_events WHERE owner_id=$1 ORDER BY id', [owner]);
const refusal = async promise => { try { await promise; } catch (error) { return error; } throw new Error('expected a refusal'); };

describe('formula in the database equals the formula in code', () => {
  it('agrees for 0 to 40 qualified friends, and hits the approved cases n = 0, 1, 2, 5, 10, 11', async () => {
    const rows = await env.sql('SELECT n, referral_discount_percent(n) AS p FROM generate_series(0, 40) n');
    for (const { n, p } of rows) expect(p).toBe(referralDiscountPercent(n));
    expect(new Map(rows.map(r => [r.n, r.p]))).toEqual(expect.objectContaining(new Map()));
    expect([0, 1, 2, 5, 10, 11].map(n => rows[n].p)).toEqual([0, 10, 12, 18, 28, 30]);
  });
});

describe('codes', () => {
  it('gives each owner one stable code, even when requested in parallel from two replicas', async () => {
    const owner = randomUUID();
    const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => env.ledgers[i % 2].codeFor(owner)));
    expect(new Set(codes).size).toBe(1);
    expect(codes[0]).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
    expect(await env.sql('SELECT count(*)::int AS n FROM referral_codes WHERE owner_id=$1', [owner])).toEqual([{ n: 1 }]);
  });
  it('gives different owners different codes', async () => {
    const codes = await Promise.all(Array.from({ length: 20 }, () => env.ledgers[0].codeFor(randomUUID())));
    expect(new Set(codes).size).toBe(20);
  });
});

describe('qualification and vesting', () => {
  it('credits nothing until the paid subscription survives the window, then credits 10% once', async () => {
    const r = await env.referrer();
    const friend = randomUUID(); const sub = ref('q');
    expect(await a().attribute(friend, r.code, T0)).toBe('attributed');
    expect(await standing(r.owner)).toEqual({ qualified: 0, discountPercent: 0, pending: 0, held: 0 });
    expect(await a().recordFirstPaid(friend, sub, T0, T0)).toBe('pending');
    expect((await standing(r.owner)).pending).toBe(1);
    expect(await a().vestDue(days(13.9))).toBe(0);
    expect(await credit(r.owner)).toEqual([]);
    expect(await a().vestDue(days(14))).toBe(1);
    expect(await standing(r.owner)).toEqual({ qualified: 1, discountPercent: 10, pending: 0, held: 0 });
    expect(await credit(r.owner)).toEqual([{ kind: 'grant', qualified_after: 1, discount_percent_after: 10, reason: 'vested' }]);
    expect(await a().vestDue(days(60))).toBe(0); // vesting again changes nothing
    expect((await credit(r.owner)).length).toBe(1);
  });

  it('follows the formula for n = 1, 2, 5, 10, 11 and stops at the cap for 12 and 15', async () => {
    const r = await env.referrer();
    const seen = new Map();
    for (let n = 1; n <= 15; n++) {
      await env.paidFriend(r.code, days(n)); // one a day, so the 24-hour burst rule does not hold anyone
      await b().vestDue(days(n + 14));
      seen.set(n, (await standing(r.owner)).discountPercent);
    }
    for (const n of [1, 2, 5, 10, 11]) expect(seen.get(n)).toBe(referralDiscountPercent(n));
    expect([seen.get(1), seen.get(2), seen.get(5), seen.get(10), seen.get(11), seen.get(12), seen.get(15)]).toEqual([10, 12, 18, 28, 30, 30, 30]);
    const events = await credit(r.owner);
    expect(events).toHaveLength(15);
    expect(events.map(e => e.discount_percent_after)).toEqual([...seen.values()]);
    expect(Math.max(...events.map(e => e.discount_percent_after))).toBe(30);
  }, 120000);

  it('vests every due friend exactly once when two replicas run the job at the same time', async () => {
    const r = await env.referrer();
    for (let i = 0; i < 9; i++) await env.paidFriend(r.code, T0);
    const runs = await Promise.all([a().vestDue(days(14)), b().vestDue(days(14)), a().vestDue(days(14)), b().vestDue(days(14))]);
    expect(runs.reduce((x, y) => x + y, 0)).toBe(9);
    const events = await credit(r.owner);
    expect(events.map(e => e.qualified_after)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]); // numbered one at a time
    expect((await standing(r.owner)).discountPercent).toBe(referralDiscountPercent(9));
  });

  it('keeps an unpaid or unattributed friend out of the credit', async () => {
    const r = await env.referrer();
    const unpaid = randomUUID();
    await a().attribute(unpaid, r.code, T0);
    const stranger = randomUUID();
    expect(await a().recordFirstPaid(stranger, ref('s'), T0, T0)).toBe('recorded');
    await a().vestDue(days(30));
    expect((await standing(r.owner)).qualified).toBe(0);
  });
});

describe('one friend, one referrer; no duplicates; no self referral', () => {
  it('refuses a self referral and an unknown code, and never grants anything for them', async () => {
    const r = await env.referrer();
    const self = await refusal(a().attribute(r.owner, r.code));
    expect(self.status).toBe(422);
    const unknown = await refusal(a().attribute(randomUUID(), 'ABCDEFGH23'));
    expect(unknown.status).toBe(404);
    const malformed = await refusal(a().attribute(randomUUID(), 'not a code'));
    expect(malformed.status).toBe(404);
    expect((await standing(r.owner)).pending).toBe(0);
  });

  it('lets a friend use one code only, even with parallel requests for different referrers', async () => {
    const r1 = await env.referrer(); const r2 = await env.referrer();
    const friend = randomUUID();
    const results = await Promise.allSettled(Array.from({ length: 16 }, (_, i) => env.ledgers[i % 2].attribute(friend, i % 2 ? r1.code : r2.code, T0)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected').every(r => r.reason.status === 409)).toBe(true);
    expect(await env.sql('SELECT count(*)::int AS n FROM referral_attributions WHERE owner_id=$1', [friend])).toEqual([{ n: 1 }]);
  });

  it('refuses a code from an account that has already paid, and a payment can only qualify once', async () => {
    const r = await env.referrer();
    const friend = randomUUID();
    expect(await a().recordFirstPaid(friend, ref('p1'), T0, T0)).toBe('recorded');
    expect((await refusal(a().attribute(friend, r.code))).status).toBe(409);
    // a second, different paid subscription is not the first one
    expect(await a().recordFirstPaid(friend, ref('p2'), T0, T0)).toBe('not_first');
  });

  it('treats the same store event twice as one, also in parallel', async () => {
    const r = await env.referrer();
    const friend = randomUUID(); const sub = ref('d');
    await a().attribute(friend, r.code, T0);
    const outcomes = await Promise.all(Array.from({ length: 10 }, (_, i) => env.ledgers[i % 2].recordFirstPaid(friend, sub, T0, T0)));
    expect(outcomes.filter(o => o === 'pending')).toHaveLength(1);
    expect(outcomes.filter(o => o === 'duplicate')).toHaveLength(9);
    await a().vestDue(days(20));
    expect(await credit(r.owner)).toHaveLength(1);
  });

  it('never lets one store subscription belong to two accounts', async () => {
    const sub = ref('shared');
    await a().recordFirstPaid(randomUUID(), sub, T0, T0);
    await expect(a().recordFirstPaid(randomUUID(), sub, T0, T0)).rejects.toMatchObject({ code: '23505' });
  });

  it('lets attribution and the first payment race without ever losing or duplicating the credit', async () => {
    const r = await env.referrer();
    for (let i = 0; i < 12; i++) {
      const friend = randomUUID(); const sub = ref('race');
      const results = await Promise.allSettled([a().attribute(friend, r.code, T0), b().recordFirstPaid(friend, sub, T0, T0)]);
      const attribution = results[0];
      const state = (await env.sql('SELECT state FROM referral_attributions WHERE owner_id=$1', [friend]))[0]?.state;
      // either the code was used first (pending) or the payment came first and the code was refused: never "attributed and paid" without qualifying
      if (attribution.status === 'fulfilled') expect(state).toBe('pending');
      else { expect(attribution.reason.status).toBe(409); expect(state).toBeUndefined(); }
    }
    await a().vestDue(days(30));
    const granted = (await credit(r.owner)).length;
    expect(granted).toBe((await env.sql("SELECT count(*)::int AS n FROM referral_attributions x JOIN referral_codes c ON c.code=x.code WHERE c.owner_id=$1 AND x.state='vested'", [r.owner]))[0].n);
  }, 120000);
});

describe('refunds', () => {
  it('a refund inside the window cancels the pending credit before it exists', async () => {
    const r = await env.referrer();
    const { sub } = await env.paidFriend(r.code, T0);
    expect(await a().recordRefund(sub, days(3))).toBe('reversed');
    expect(await a().vestDue(days(30))).toBe(0);
    expect((await standing(r.owner)).qualified).toBe(0);
    expect(await credit(r.owner)).toEqual([]);
  });

  it('a refund after vesting takes the credit back, lowers the tier, and is recorded once', async () => {
    const r = await env.referrer();
    const friends = [];
    for (let i = 0; i < 5; i++) friends.push(await env.paidFriend(r.code, T0));
    await a().vestDue(days(14));
    expect((await standing(r.owner)).discountPercent).toBe(18);
    expect(await a().recordRefund(friends[2].sub, days(40))).toBe('credit_reversed');
    expect(await standing(r.owner)).toMatchObject({ qualified: 4, discountPercent: 16 });
    const outcomes = await Promise.all(Array.from({ length: 8 }, (_, i) => env.ledgers[i % 2].recordRefund(friends[2].sub, days(41))));
    expect(outcomes.every(o => o === 'duplicate')).toBe(true);
    const events = await credit(r.owner);
    expect(events.filter(e => e.kind === 'reversal')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ kind: 'reversal', qualified_after: 4, discount_percent_after: 16, reason: 'refund' });
  });

  it('a refund and the vesting job racing never leave credit for a refunded friend', async () => {
    const r = await env.referrer();
    const { sub } = await env.paidFriend(r.code, T0);
    await Promise.all([a().vestDue(days(14)), b().recordRefund(sub, days(14))]);
    await a().vestDue(days(15));
    expect(await standing(r.owner)).toMatchObject({ qualified: 0, discountPercent: 0 });
  });

  it('reports a refund for a subscription it never saw, or one that was not referred, without changing anything', async () => {
    expect(await a().recordRefund(ref('nobody'))).toBe('unknown');
    const stranger = randomUUID(); const sub = ref('plain');
    await a().recordFirstPaid(stranger, sub, T0, T0);
    expect(await a().recordRefund(sub)).toBe('not_referred');
  });

  it('a refunded friend cannot qualify again by paying a second time', async () => {
    const r = await env.referrer();
    const { friend, sub } = await env.paidFriend(r.code, T0);
    await a().recordRefund(sub, days(2));
    expect(await a().recordFirstPaid(friend, ref('again'), days(5), days(5))).toBe('not_first');
    await a().vestDue(days(60));
    expect((await standing(r.owner)).qualified).toBe(0);
  });
});

describe('fraud review', () => {
  it('holds the 11th attribution within 24 hours and credits nothing until an operator approves', async () => {
    const r = await env.referrer();
    for (let i = 0; i < 10; i++) expect(await a().attribute(randomUUID(), r.code, T0)).toBe('attributed');
    const friend = randomUUID(); const sub = ref('burst');
    expect(await a().attribute(friend, r.code, T0)).toBe('held');
    expect(await a().recordFirstPaid(friend, sub, T0, T0)).toBe('pending');
    expect(await a().vestDue(days(30))).toBe(0);
    expect((await standing(r.owner)).held).toBe(1);
    expect(await a().review(friend, 'approve', days(30))).toBe('approved');
    expect(await a().vestDue(days(30))).toBe(1);
    expect((await standing(r.owner)).qualified).toBe(1);
  });

  it('a rejected attribution never earns credit, and a later refund of it changes nothing', async () => {
    const r = await env.referrer();
    for (let i = 0; i < 10; i++) await a().attribute(randomUUID(), r.code, T0);
    const friend = randomUUID(); const sub = ref('rej');
    await a().attribute(friend, r.code, T0);
    await a().recordFirstPaid(friend, sub, T0, T0);
    expect(await a().review(friend, 'reject', days(1))).toBe('rejected');
    expect(await a().review(friend, 'reject', days(1))).toBe('not_held');
    await a().vestDue(days(60));
    expect((await standing(r.owner)).qualified).toBe(0);
    expect(await a().recordRefund(sub, days(61))).toBe('duplicate');
  });

  it('holds two accounts that refer each other', async () => {
    const x = await env.referrer(); const y = await env.referrer();
    expect(await a().attribute(y.owner, x.code, T0)).toBe('attributed');
    expect(await a().attribute(x.owner, y.code, T0)).toBe('held');
    expect(await a().review(x.owner, 'reject')).toBe('rejected');
  });

  it('answers a review for an unknown friend or a bad decision safely', async () => {
    expect(await a().review(randomUUID(), 'approve')).toBe('not_found');
    await expect(a().review(randomUUID(), 'maybe')).rejects.toMatchObject({ code: '22023' });
  });

  it('keeps an audit trail of what happened, with no counterpart identity', async () => {
    const r = await env.referrer();
    const { friend, sub } = await env.paidFriend(r.code, T0);
    await a().vestDue(days(14));
    await a().recordRefund(sub, days(20));
    const events = (await env.sql('SELECT owner_id, event, detail FROM referral_audit WHERE owner_id = ANY($1) ORDER BY id', [[r.owner, friend]]));
    expect(events.map(e => e.event)).toEqual(expect.arrayContaining(['code_created', 'attributed', 'first_paid', 'vested', 'refunded', 'credit_reversed']));
    const text = JSON.stringify(events.map(e => e.detail));
    expect(text).not.toContain(friend);
    expect(text).not.toContain(r.owner);
  });
});

describe('erasure', () => {
  const erase = owner => env.sql('DELETE FROM user_profiles WHERE owner_id=$1', [owner]);
  const rowsFor = async owner => (await Promise.all(['referral_codes', 'referral_first_paid', 'referral_attributions', 'referral_credit_events', 'referral_audit']
    .map(async table => (await env.sql(`SELECT count(*)::int AS n FROM ${table} WHERE owner_id=$1`, [owner]))[0].n))).reduce((x, y) => x + y, 0);

  it('removes everything about an erased friend, but the credit already granted to the referrer stays', async () => {
    const r = await env.referrer();
    const { friend } = await env.paidFriend(r.code, T0);
    await a().vestDue(days(14));
    await erase(friend);
    expect(await rowsFor(friend)).toBe(0);
    expect(await env.sql('SELECT count(*)::int AS n FROM referral_attributions WHERE owner_id=$1', [friend])).toEqual([{ n: 0 }]);
    expect(await standing(r.owner)).toMatchObject({ qualified: 1, discountPercent: 10 });
  });

  it('still reverses the credit when the friend erased their account after it vested and then refunded', async () => {
    const r = await env.referrer();
    const { friend, sub } = await env.paidFriend(r.code, T0);
    await a().vestDue(days(14));
    expect(await standing(r.owner)).toMatchObject({ qualified: 1, discountPercent: 10 });
    await erase(friend);
    expect(await a().recordRefund(sub, days(20))).toBe('credit_reversed');
    expect(await standing(r.owner)).toMatchObject({ qualified: 0, discountPercent: 0 });
    const outcomes = await Promise.all(Array.from({ length: 6 }, (_, i) => env.ledgers[i % 2].recordRefund(sub, days(21))));
    expect(outcomes.every(o => o === 'duplicate')).toBe(true);
    expect((await credit(r.owner)).filter(e => e.kind === 'reversal')).toHaveLength(1);
    const stored = await env.sql('SELECT subscription_digest FROM referral_credit_events WHERE owner_id=$1', [r.owner]);
    expect(JSON.stringify(stored)).not.toContain(sub); // only the digest of the store reference is kept
  });

  it('a friend who erased before the credit vested earns nothing, and a refund then changes nothing', async () => {
    const r = await env.referrer();
    const { friend, sub } = await env.paidFriend(r.code, T0);
    await erase(friend);
    expect(await a().vestDue(days(30))).toBe(0);
    expect(await a().recordRefund(sub, days(31))).toBe('unknown');
    expect((await standing(r.owner)).qualified).toBe(0);
  });

  it('a subscription that already earned a credit cannot earn another after its owner erased, and never stalls vesting', async () => {
    const r1 = await env.referrer(); const r2 = await env.referrer();
    const { friend, sub } = await env.paidFriend(r1.code, T0);
    await a().vestDue(days(14));
    await erase(friend);
    // the same person signs up again and restores the same store subscription
    const again = randomUUID();
    await a().attribute(again, r2.code, days(15));
    expect(await a().recordFirstPaid(again, sub, days(15), days(15))).toBe('already_credited');
    // an unrelated friend of another referrer is due and must still vest
    const other = await env.paidFriend(r2.code, days(16));
    expect(await a().vestDue(days(31))).toBe(1);
    expect(await standing(r2.owner)).toMatchObject({ qualified: 1, discountPercent: 10 });
    expect(other.friend).toBeDefined();
    expect(await standing(r1.owner)).toMatchObject({ qualified: 1, discountPercent: 10 });
  });

  it('vesting closes an attribution that conflicts with an existing credit instead of failing the batch', async () => {
    const r1 = await env.referrer(); const r2 = await env.referrer();
    const { friend, sub } = await env.paidFriend(r1.code, T0);
    await a().vestDue(days(14));
    await erase(friend);
    const again = randomUUID();
    await a().attribute(again, r2.code, days(15));
    // simulate a pending row created before the guard existed (an older write path)
    await env.sql("INSERT INTO referral_first_paid(owner_id, subscription_ref, paid_at) VALUES ($1,$2,$3)", [again, sub, days(15)]);
    await env.sql("UPDATE referral_attributions SET state='pending', subscription_ref=$2, paid_at=$3, vests_at=$3 WHERE owner_id=$1", [again, sub, days(15)]);
    const other = await env.paidFriend(r2.code, days(16));
    expect(await a().vestDue(days(31))).toBe(1);
    expect((await env.sql('SELECT state FROM referral_attributions WHERE owner_id=$1', [again]))[0].state).toBe('rejected');
    expect((await env.sql('SELECT state FROM referral_attributions WHERE owner_id=$1', [other.friend]))[0].state).toBe('vested');
    expect(await standing(r2.owner)).toMatchObject({ qualified: 1 });
  });

  it('removes an erased referrer, their code, their ledger and the links to their friends', async () => {
    const r = await env.referrer();
    const { friend } = await env.paidFriend(r.code, T0);
    await a().vestDue(days(14));
    await erase(r.owner);
    expect(await rowsFor(r.owner)).toBe(0);
    expect(await env.sql('SELECT count(*)::int AS n FROM referral_attributions WHERE code=$2 OR owner_id=$1', [r.owner, r.code])).toEqual([{ n: 0 }]);
    expect(await env.sql('SELECT count(*)::int AS n FROM user_profiles WHERE owner_id=$1', [friend])).toEqual([{ n: 1 }]);
  });
});
