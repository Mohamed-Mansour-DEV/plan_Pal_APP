/**
 * DC-048: the cost dashboard data and the spend alert. Read-only queries over `usage_events`, which holds
 * numbers and labels only. Costs are quantity x the dated price in the stored price version, so while the
 * price book holds ASSUMED placeholders every cost here is an assumption, not an invoice.
 */
import type { DatabaseDependency } from '../../database.js';
import { logEvent } from '../../observability/log.js';

export type SpendRow = Readonly<{ day: string; provider: string; model: string; unit: string; priceVersion: string; basis: string; quantity: number; costMicros: number; events: number }>;

/** Spend per UTC day, provider, model and unit for the last `days` days (today included). */
export async function spendByDay(database: DatabaseDependency, days = 7): Promise<SpendRow[]> {
  if (!database.transaction) throw new Error('Data service is unavailable.');
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new RangeError('days must be 1..366');
  const { rows } = await database.transaction((client) => client.query<{
    day: string; provider: string; model: string; unit: string; price_version: string; basis: string; quantity: string; cost_micros: string; events: string;
  }>(`
    SELECT to_char(date_trunc('day', occurred_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, provider, model, unit, price_version, basis,
      sum(quantity)::text AS quantity, sum(cost_micros)::text AS cost_micros, count(*)::text AS events
    FROM usage_events WHERE occurred_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - make_interval(days => $1::int - 1)
    GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 1, 2, 3, 4`, [days]));
  return rows.map((row) => ({ day: row.day, provider: row.provider, model: row.model, unit: row.unit, priceVersion: row.price_version, basis: row.basis,
    quantity: Number(row.quantity), costMicros: Number(row.cost_micros), events: Number(row.events) }));
}

export type SpendCheck = Readonly<{
  /** Today's total, UTC, in micro-currency units (an assumption while prices are placeholders). */
  todayMicros: number;
  thresholdMicros: number;
  overBudget: boolean;
  protection: Readonly<{ active: boolean; tripCount: number; lastReason: string | null }>;
}>;

/**
 * Compares today's recorded spend with the configured threshold. Writes the DC-047 style log line with a
 * `SpendOverBudget` metric only when over; the alarm in infra/observability/alarms.json watches that metric.
 */
export async function checkSpend(database: DatabaseDependency, thresholdMicros: number): Promise<SpendCheck> {
  if (!database.transaction) throw new Error('Data service is unavailable.');
  const row = await database.transaction(async (client) => (await client.query<{ today: string; active: boolean; trips: string; reason: string | null }>(`
    SELECT COALESCE((SELECT sum(cost_micros) FROM usage_events WHERE occurred_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0)::text AS today,
      p.tripped_until > now() AS active, p.trip_count::text AS trips, p.last_reason AS reason
    FROM provider_protection p WHERE p.id = 1`)).rows[0]!);
  const todayMicros = Number(row.today);
  const overBudget = todayMicros > thresholdMicros;
  if (overBudget) {
    logEvent('spend_alert', { today_micros: todayMicros, threshold_micros: thresholdMicros }, [{ name: 'SpendOverBudget', value: 1, unit: 'Count' }]);
  }
  return { todayMicros, thresholdMicros, overBudget, protection: { active: row.active, tripCount: Number(row.trips), lastReason: row.reason } };
}
