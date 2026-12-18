/**
 * DC-047 failure drill, on this machine only. Starts the real API and worker,
 * breaks three things, and checks which alarm rules fire on their own output.
 *
 *   1. the AI provider rate limits every call
 *   2. the classification worker is killed
 *   3. the database becomes unreachable
 *
 *   npm run build && npm run ops:drill
 *
 * Needs DATABASE_URL (loopback). Creates and drops its own database. Takes about
 * four minutes, because the worker alarm needs three silent minutes. No real AI
 * call is made. It does not send a page: delivery exists only once deployed.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { firing, metricsFrom } from './alarms.mjs';
import { runSynthetic } from '../../apps/api/src/jobs/synthetic.ts';
import { configureLogging } from '../../apps/api/src/observability/log.ts';

const out = 'test-results/drill';
const database = 'planpal_drill_' + randomUUID().replaceAll('-', '');
const source = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1', '[::1]'].includes(source.hostname)) throw new Error('A loopback database is required.');

const lines = [], points = [], timeline = [], children = [], servers = [];
const record = (line) => { if (line) { lines.push(line); points.push(...metricsFrom(line)); } };
const note = (text) => { const entry = `${new Date().toISOString()} ${text}`; timeline.push(entry); console.log(entry); };
const listen = (server, port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server.address().port)));
const freePort = async () => { const s = createTcpServer(); const port = await listen(s); await new Promise((r) => s.close(r)); return port; };

function start(file, env) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.on('data', (chunk) => { const parts = (rest + chunk).split('\n'); rest = parts.pop(); parts.forEach(record); });
  }
  children.push(child);
  return child;
}

async function until(label, seconds, check) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(1000);
  }
  throw new Error('Timed out waiting for: ' + label);
}
const expectAlarm = async (name, seconds) => {
  await until(name, seconds, () => firing(points).includes(name));
  note(`ALARM ${name}`);
};

const admin = new pg.Client({ connectionString: source.href });
let failed = false;
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}"`);
  const direct = new URL(source.href); direct.pathname = '/' + database;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: direct.href }, windowsHide: true });
  if (migration.status !== 0) throw new Error('Migration failed.');

  // The API and worker reach the database through this proxy, so it can be cut.
  const sockets = new Set();
  let databaseUp = true;
  const proxy = createTcpServer((client) => {
    if (!databaseUp) return client.destroy();
    const upstream = connect(Number(source.port || 5432), source.hostname.replace(/[[\]]/g, ''));
    for (const socket of [client, upstream]) { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket)); }
    client.pipe(upstream).pipe(client);
  });
  servers.push(proxy);
  const proxied = new URL(direct.href); proxied.hostname = '127.0.0.1'; proxied.port = String(await listen(proxy));

  const provider = createServer((request, response) => {
    request.resume();
    request.on('end', () => { response.writeHead(429, { 'Content-Type': 'application/json' }); response.end('{"error":{"message":"slow down"}}'); });
  });
  servers.push(provider);
  const providerPort = await listen(provider);

  // Six funded, consenting owners; each job is on its last attempt, so a failure is final.
  const owners = Array.from({ length: 6 }, () => randomUUID());
  const db = new pg.Client({ connectionString: direct.href });
  await db.connect();
  const seed = async () => {
    for (const owner of owners) {
      await db.query('INSERT INTO user_profiles(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
      await db.query("INSERT INTO consents(owner_id,ai_sharing,document_version,granted_at) VALUES ($1,true,'ai-sharing-2026-12-v1',now()) ON CONFLICT DO NOTHING", [owner]);
      const task = (await db.query("INSERT INTO tasks(owner_id,title) VALUES ($1,'Drill task') RETURNING id", [owner])).rows[0].id;
      await db.query("INSERT INTO classifications(task_id,owner_id,context_version,state) SELECT $1,$2,context_version,'pending' FROM user_profiles WHERE owner_id=$2", [task, owner]);
      await db.query("INSERT INTO jobs(owner_id,kind,state,task_id,source_version,context_version,attempt,max_attempts,trace_id) VALUES ($1,'classification','queued',$2,1,1,4,5,$3)", [owner, task, randomUUID()]);
    }
  };

  const apiPort = await freePort();
  const base = `http://127.0.0.1:${apiPort}`;
  const env = { DATABASE_URL: proxied.href, PLANPAL_ENV: 'drill', NODE_ENV: 'test', OBSERVABILITY_INTERVAL_MS: '5000',
    API_HOST: '127.0.0.1', API_PORT: String(apiPort), CLASSIFICATION_ENABLED: 'true', CLASSIFICATION_ALLOWED_OWNERS: owners.join(','),
    OPENAI_API_KEY: 'drill-placeholder', CLASSIFIER_MODEL: 'drill', OPENAI_BASE_URL: `http://127.0.0.1:${providerPort}/v1`,
    NO_PROXY: '127.0.0.1,localhost' };
  start('apps/api/dist/server.js', env);
  const worker = start('apps/api/dist/jobs/classification-worker.js', env);
  configureLogging({ service: 'synthetic', sink: record, environment: 'drill' });

  await until('API ready', 30, async () => (await fetch(base + '/health/ready').catch(() => null))?.ok);
  await until('worker heartbeat', 30, () => points.some((p) => p.metric === 'WorkerHeartbeat'));
  if (!await runSynthetic(base)) throw new Error('The synthetic journey failed before anything was broken.');
  const before = firing(points).filter((name) => name !== 'worker-silent'); // needs three minutes of history
  if (before.length) throw new Error('Alarms firing before the drill: ' + before.join(', '));
  note('baseline: healthy, no alarm');

  note('break 1: the AI provider answers 429');
  await seed();
  await expectAlarm('provider-429', 60);
  await expectAlarm('dead-letter', 60);

  note('break 2: kill the worker');
  worker.kill('SIGKILL');
  await expectAlarm('worker-silent', 260);

  note('break 3: cut the database');
  databaseUp = false;
  sockets.forEach((socket) => socket.destroy());
  await runSynthetic(base);
  await runSynthetic(base);
  await expectAlarm('synthetic-failure', 10);
  for (let i = 0; i < 3; i++) await fetch(base + '/health/ready');
  await expectAlarm('api-server-errors', 10);

  note('restore the database');
  databaseUp = true;
  await until('API ready again', 30, async () => (await fetch(base + '/health/ready').catch(() => null))?.ok);
  note('recovered: API is ready');
  await db.end();

  const leaked = lines.filter((line) => /Drill task|drill-placeholder|slow down|postgres(ql)?:\/\//i.test(line));
  if (leaked.length) throw new Error(`${leaked.length} log lines contain task text, a key, a provider message or a connection string.`);
  note(`redaction: ${lines.length} log lines checked, none contains task text, key, provider message or connection string`);
  note('DRILL PASSED');
} catch (error) {
  failed = true;
  note('DRILL FAILED: ' + error.message);
} finally {
  children.forEach((child) => child.kill('SIGKILL'));
  servers.forEach((server) => server.close());
  await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => {});
  await admin.end().catch(() => {});
  mkdirSync(out, { recursive: true });
  writeFileSync(out + '/timeline.log', timeline.join('\n') + '\n');
  writeFileSync(out + '/processes.log', lines.join('\n') + '\n');
  process.exit(failed ? 1 : 0);
}
