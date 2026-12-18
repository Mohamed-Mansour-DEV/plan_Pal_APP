/**
 * DC-059: the qualified referral ledger, as a thin typed layer over the SQL functions of migration 009.
 *
 * Every rule that moves credit lives in PostgreSQL (one transaction per call, row locks, unique constraints), so
 * any number of API replicas, workers and operators share one ledger and parallel or repeated events cannot
 * double-grant or bypass a rule. This class only maps the database answers to typed results and HTTP-style errors.
 *
 * NOT wired to a public route and NOT called by a store-event processor yet: DC-056 (verified subscription
 * entitlements) owns verifying a store event, and must call `recordFirstPaid` / `recordRefund` only for events it
 * has verified. A client request must never reach those two methods.
 */
import { randomInt } from 'node:crypto';
import type { DatabaseDependency } from '../../database.js';
import { DomainError, type Client } from '../domain/http.js';
import { CODE_ALPHABET, normalizeReferralCode } from './policy.js';

export type AttributionOutcome = 'attributed' | 'held';
export type FirstPaidOutcome = 'pending' | 'recorded' | 'duplicate' | 'not_first' | 'already_credited';
export type RefundOutcome = 'reversed' | 'credit_reversed' | 'duplicate' | 'not_referred' | 'unknown';
export type ReviewOutcome = 'approved' | 'rejected' | 'not_held' | 'not_found';
export type Standing = Readonly<{ qualified: number; discountPercent: number; pending: number; held: number }>;

const REFUSALS: Readonly<Record<string, DomainError>> = {
  unknown_code: new DomainError(404, 'NOT_FOUND', 'This referral code is not valid.'),
  self_referral: new DomainError(422, 'VALIDATION_ERROR', 'You cannot use your own referral code.'),
  already_paid: new DomainError(409, 'VERSION_CONFLICT', 'Referral codes are for accounts that have not subscribed yet.'),
  already_attributed: new DomainError(409, 'VERSION_CONFLICT', 'This account already used a referral code.'),
};

const newCode = () => Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export class ReferralLedger {
  constructor(private readonly database: DatabaseDependency) {}

  #tx<T>(run: (client: Client) => Promise<T>) {
    if (!this.database.transaction) throw new DomainError(503, 'PROVIDER_UNAVAILABLE', 'Data service is unavailable.');
    return this.database.transaction(run);
  }

  /** The owner's referral code, created on first use. Safe to call concurrently. */
  async codeFor(owner: string): Promise<string> {
    return this.#tx(async client => {
      await client.query('INSERT INTO user_profiles(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
      await client.query('SELECT 1 FROM user_profiles WHERE owner_id = $1 FOR UPDATE', [owner]);
      const existing = await client.query<{ code: string }>('SELECT code FROM referral_codes WHERE owner_id = $1', [owner]);
      if (existing.rows[0]) return existing.rows[0].code;
      for (let attempt = 0; attempt < 8; attempt++) {
        await client.query('SAVEPOINT code');
        try {
          const { rows } = await client.query<{ code: string }>('INSERT INTO referral_codes(owner_id, code) VALUES ($1, $2) RETURNING code', [owner, newCode()]);
          await client.query('RELEASE SAVEPOINT code');
          await client.query("SELECT referral_log($1, 'code_created')", [owner]);
          return rows[0]!.code;
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT code');
          if ((error as { code?: string }).code !== '23505') throw error; // a code collision: draw another
        }
      }
      throw new Error('Could not allocate a referral code.');
    });
  }

  /** A friend redeems a code. Refusals are DomainErrors; a suspicious but allowed attribution is returned as 'held'. */
  async attribute(friend: string, rawCode: string, at?: Date): Promise<AttributionOutcome> {
    const code = normalizeReferralCode(rawCode);
    if (!code) throw REFUSALS.unknown_code!;
    const outcome = await this.#tx(async client => (await client.query<{ r: string }>('SELECT referral_attribute($1, $2, COALESCE($3::timestamptz, now())) AS r', [friend, code, at ?? null])).rows[0]!.r);
    const refusal = REFUSALS[outcome];
    if (refusal) throw refusal;
    return outcome as AttributionOutcome;
  }

  /** INTERNAL (DC-056): a store-verified first paid subscription. */
  async recordFirstPaid(friend: string, subscriptionRef: string, paidAt: Date, at?: Date): Promise<FirstPaidOutcome> {
    return this.#tx(async client => (await client.query<{ r: FirstPaidOutcome }>(
      'SELECT referral_first_paid($1, $2, $3::timestamptz, COALESCE($4::timestamptz, now())) AS r', [friend, subscriptionRef, paidAt, at ?? null])).rows[0]!.r);
  }

  /** INTERNAL (DC-056): a store-verified refund or chargeback of that subscription. */
  async recordRefund(subscriptionRef: string, at?: Date): Promise<RefundOutcome> {
    return this.#tx(async client => (await client.query<{ r: RefundOutcome }>('SELECT referral_refund($1, COALESCE($2::timestamptz, now())) AS r', [subscriptionRef, at ?? null])).rows[0]!.r);
  }

  /** Grants credit for every friend whose window passed. Run on a schedule. Returns how many were granted. */
  async vestDue(at?: Date, limit = 100): Promise<number> {
    return this.#tx(async client => (await client.query<{ r: number }>('SELECT referral_vest_due(COALESCE($1::timestamptz, now()), $2) AS r', [at ?? null, limit])).rows[0]!.r);
  }

  /** Operator decision on a held attribution. */
  async review(friend: string, decision: 'approve' | 'reject', at?: Date): Promise<ReviewOutcome> {
    return this.#tx(async client => (await client.query<{ r: ReviewOutcome }>('SELECT referral_review($1, $2, COALESCE($3::timestamptz, now())) AS r', [friend, decision, at ?? null])).rows[0]!.r);
  }

  async standing(referrer: string): Promise<Standing> {
    return this.#tx(async client => {
      const { rows } = await client.query<{ qualified: number; discount_percent: number; pending: number; held: number }>('SELECT * FROM referral_standing($1)', [referrer]);
      const row = rows[0]!;
      return { qualified: row.qualified, discountPercent: row.discount_percent, pending: row.pending, held: row.held };
    });
  }
}
