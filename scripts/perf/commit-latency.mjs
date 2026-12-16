// DC-031: how long one commit takes on the database in DATABASE_URL, to separate storage
// (WAL flush) cost from API cost in the performance sample. Creates and drops one probe table, dc031_commit_probe.
// Prints settings and timings only; never the connection string.
import { performance } from 'node:perf_hooks';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('A loopback DATABASE_URL is required.');
const client = new pg.Client({ connectionString: url.href });
await client.connect();
const setting = async (name) => (await client.query(`SELECT current_setting('${name}') AS value`)).rows[0].value;
const settings = {};
for (const name of ['server_version', 'wal_sync_method', 'synchronous_commit', 'fsync', 'shared_buffers']) settings[name] = await setting(name);
await client.query('CREATE TABLE IF NOT EXISTS dc031_commit_probe (id int PRIMARY KEY, n int)');
await client.query('INSERT INTO dc031_commit_probe VALUES (1, 0) ON CONFLICT DO NOTHING');
const time = async (sqls, runs = 30) => {
  const values = [];
  for (let index = 0; index < runs; index++) {
    const start = performance.now();
    for (const sql of sqls) await client.query(sql);
    values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  const rank = (p) => values[Math.ceil(p * values.length) - 1];
  return { n: values.length, p50: +rank(0.5).toFixed(1), p95: +rank(0.95).toFixed(1), max: +values.at(-1).toFixed(1) };
};
const result = {
  settings,
  read_only_transaction: await time(['BEGIN', 'SELECT 1', 'COMMIT']),
  row_lock_transaction: await time(['BEGIN', 'SELECT n FROM dc031_commit_probe WHERE id=1 FOR UPDATE', 'COMMIT']),
  update_transaction: await time(['BEGIN', 'UPDATE dc031_commit_probe SET n=n+1 WHERE id=1', 'COMMIT']),
};
await client.query('DROP TABLE dc031_commit_probe');
await client.end();
console.log(JSON.stringify(result, null, 2));
