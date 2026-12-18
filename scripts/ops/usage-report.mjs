/**
 * DC-048 cost dashboard and spend alert check.
 *
 *   npm run usage:report               spend per UTC day, model and unit for the last 7 days (Markdown)
 *   npm run usage:report -- --days 30
 *   npm run usage:alerts               exits 1 (and writes the SpendOverBudget metric line) when today's
 *                                      spend is above USAGE_SPEND_ALERT_MICROS_PER_DAY, or when provider
 *                                      protection is active. Run it from a scheduler.
 *
 * Costs are quantity x the dated price in each row's price version. While the price book holds ASSUMED
 * placeholders every cost shown is an assumption. The database URL is never printed.
 */
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { configureLogging } from '../../apps/api/src/observability/log.ts';
import { readUsageLimits } from '../../apps/api/src/modules/usage/governor.ts';
import { checkSpend, spendByDay } from '../../apps/api/src/modules/usage/report.ts';

const args = process.argv.slice(2);
const check = args.includes('--check');
const daysAt = args.indexOf('--days');
const days = daysAt >= 0 ? Number(args[daysAt + 1]) : 7;
if (!process.env.DATABASE_URL) { process.stderr.write('DATABASE_URL is required.\n'); process.exit(2); }

const database = new PostgresDatabase(process.env.DATABASE_URL);
const money = (micros) => (micros / 1e6).toFixed(4);
try {
  const limits = readUsageLimits(process.env);
  if (check) configureLogging({ service: 'usage-alerts' });
  const spend = await checkSpend(database, limits.spendAlertMicrosPerDay);
  const failing = spend.overBudget || spend.protection.active;
  if (check) {
    process.stderr.write(`today=${money(spend.todayMicros)} threshold=${money(spend.thresholdMicros)} (currency units, ASSUMED prices) protection=${spend.protection.active ? 'ON' : 'off'} trips=${spend.protection.tripCount}\n`);
    process.exitCode = failing ? 1 : 0;
  } else {
    const rows = await spendByDay(database, days);
    process.stdout.write('| day (UTC) | provider | model | unit | basis | price version | quantity | cost (ASSUMED prices) |\n|---|---|---|---|---|---|---:|---:|\n');
    for (const row of rows) process.stdout.write(`| ${row.day} | ${row.provider} | ${row.model} | ${row.unit} | ${row.basis} | ${row.priceVersion} | ${row.quantity} | ${money(row.costMicros)} |\n`);
    process.stdout.write(`\nToday: ${money(spend.todayMicros)} of ${money(spend.thresholdMicros)} alert threshold. Provider protection: ${spend.protection.active ? 'ON' : 'off'} (trips so far: ${spend.protection.tripCount}).\n`);
  }
} finally {
  await database.close();
}
