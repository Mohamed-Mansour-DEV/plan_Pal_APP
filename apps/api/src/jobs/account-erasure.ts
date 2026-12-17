/**
 * DC-040 maintenance: finish account erasures left in `processing` (for example
 * after a provider outage) and remove public requests never verified within
 * UNVERIFIED_REQUEST_DAYS.
 *
 *   npm run jobs:account:erasure
 *
 * Safe to run at any time or more than once. Prints counts only. Scheduling it
 * is a deployment concern (DC-030/DC-044).
 */
import { ConfigurationError } from '../config.js';
import { PostgresDatabase } from '../database.js';
import { AccountErasure } from '../modules/account/erasure.js';
import { accountErasureConfig, SupabaseAccountAdmin } from '../modules/account/provider.js';

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new ConfigurationError(['DATABASE_URL']);
  const config = accountErasureConfig(process.env);
  if (!config.admin) throw new ConfigurationError(['SUPABASE_URL', 'SUPABASE_SECRET_KEY']);
  const db = new PostgresDatabase(url);
  try {
    const counts = await new AccountErasure({ database: db, admin: new SupabaseAccountAdmin(config.admin) }).resumePending();
    process.stdout.write(`Account erasure: ${JSON.stringify(counts)}\n`);
  } finally {
    await db.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(error instanceof ConfigurationError ? `${error.message}\n` : 'Account erasure job failed.\n');
  process.exitCode = 1;
});
