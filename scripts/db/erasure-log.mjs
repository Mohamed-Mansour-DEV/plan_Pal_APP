// DC-040 erasure log for backup restores.
//   npm run db:erasure:export -- <file>   write every tombstone to <file>
//   npm run db:erasure:replay -- <file>   after a restore: load the log, then erase
//                                         every restored account it names
// The log holds owner digests (SHA-256 of the owner UUID), receipt IDs and times
// only. Keep the latest export with, and for longer than, every backup.
import { readFile, writeFile } from 'node:fs/promises';
import { createDatabaseClient, reportDatabaseFailure } from './shared.mjs';

const FORMAT = 'planpal-erasure-log/1';
const [mode, file] = process.argv.slice(2);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let client;

try {
  if (!['export', 'replay'].includes(mode) || !file) throw new Error('Usage: erasure-log.mjs export|replay <file>');
  client = createDatabaseClient();
  await client.connect();
  if (mode === 'export') {
    const { rows } = await client.query('SELECT owner_digest, receipt_id, erased_at FROM account_erasure_tombstones ORDER BY erased_at, owner_digest');
    const entries = rows.map(row => ({ owner_digest: row.owner_digest, receipt_id: row.receipt_id, erased_at: row.erased_at.toISOString() }));
    await writeFile(file, JSON.stringify({ format: FORMAT, entries }, null, 2) + '\n', 'utf8');
    process.stdout.write(`Erasure log exported: ${JSON.stringify({ entries: entries.length })}\n`);
  } else {
    const log = JSON.parse(await readFile(file, 'utf8'));
    if (log?.format !== FORMAT || !Array.isArray(log.entries)) throw new Error('Unsupported erasure log.');
    for (const entry of log.entries) {
      if (!/^[a-f0-9]{64}$/.test(entry?.owner_digest ?? '') || !uuid.test(entry?.receipt_id ?? '') || Number.isNaN(Date.parse(entry?.erased_at ?? ''))) {
        throw new Error('Invalid erasure log entry.');
      }
    }
    await client.query('BEGIN');
    for (const entry of log.entries) {
      await client.query('INSERT INTO account_erasure_tombstones(owner_digest, receipt_id, erased_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [entry.owner_digest, entry.receipt_id, entry.erased_at]);
    }
    const { rows } = await client.query('SELECT dc040_replay_erasures() AS erased');
    await client.query('COMMIT');
    process.stdout.write(`Erasure log replayed: ${JSON.stringify({ entries: log.entries.length, accounts_erased: rows[0].erased })}\n`);
  }
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => {});
  reportDatabaseFailure(`Erasure log ${mode ?? ''}`.trim(), error);
  if (error instanceof Error && /^(Usage|Unsupported|Invalid erasure)/.test(error.message)) process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
} finally {
  await client?.end().catch(() => {});
}
