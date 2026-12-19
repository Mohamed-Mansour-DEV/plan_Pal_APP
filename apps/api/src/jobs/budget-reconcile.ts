/**
 * DC-065 scheduled reconciliation of the budget ledger. Run it from a scheduler (for example every 5 minutes):
 *   npm run jobs:budget:reconcile
 * It closes reservations that a crash or a timeout left open (ages are in the budget policy), keeps their cost,
 * releases the customer's units, then emits the exposure gauges and the near-ceiling alert. Safe to run on several
 * hosts at once and to repeat. It never calls a provider and reads no task text.
 * `npm run jobs:budget:reconcile -- --verify` also checks the ledger invariant (counters equal the entries) and fails
 * the run when it does not hold. That scan reads every reservation, so run it daily, not every few minutes.
 */
import { ConfigurationError } from '../config.js';
import { PostgresDatabase } from '../database.js';
import { configureLogging, logError, logEvent } from '../observability/log.js';
import { readBudgetPolicy } from '../modules/usage/budget-policy.js';
import { readUsageLimits, UsageGovernor } from '../modules/usage/governor.js';
import { BudgetLedger } from '../modules/usage/ledger.js';
import { checkBudget, verifyLedger } from '../modules/usage/ledger-report.js';
import { PlanMeter, readPlanPolicy } from '../modules/usage/plan.js';

async function main() {
  configureLogging({ service: 'budget-reconcile' });
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigurationError(['DATABASE_URL']);
  const database = new PostgresDatabase(url);
  try {
    const policy = readBudgetPolicy(process.env);
    const governor = new UsageGovernor(database, readUsageLimits(process.env), { plan: new PlanMeter(database, readPlanPolicy(process.env)), ledger: new BudgetLedger(policy) });
    const result = await governor.reconcile();
    const check = await checkBudget(database, { globalCeilingMicros: policy.global.moneyMicrosPerDay, alertPercent: policy.alertPercent, staleAfterSeconds: policy.reconcile.reservedMaxAgeSeconds });
    if (process.argv.includes('--verify')) {
      const verified = await verifyLedger(database);
      logEvent('budget_verify', { mismatches: verified.mismatches }, [{ name: 'BudgetLedgerMismatches', value: verified.mismatches, unit: 'Count' }]);
      process.stdout.write(`Ledger check: ${verified.mismatches} mismatches${verified.details.length ? ` (${verified.details.join(', ')})` : ''}.\n`);
      if (verified.mismatches > 0) process.exitCode = 1;
    }
    logEvent('budget_reconcile', { examined: result.examined, reconciled: result.reconciled, spent_micros: result.microsSpent });
    process.stdout.write(`Reconciled ${result.reconciled} of ${result.examined} open reservations (${result.microsSpent} micro-USD kept as spend). Open exposure: ${check.open.exposureMicros} micro-USD.\n`);
  } finally { await database.close(); }
}

void main().catch((error: unknown) => {
  if (error instanceof ConfigurationError) process.stderr.write(`${error.message}\n`);
  else { logError('budget_reconcile_failed', error); process.stderr.write('Budget reconciliation failed.\n'); }
  process.exitCode = 1;
});
