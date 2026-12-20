import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const root = fileURLToPath(new URL('../../', import.meta.url));

/** Loopback-only connection settings from DATABASE_URL. Never logs the URL or password. */
export function loopbackUrl() {
  let url;
  try { url = new URL(process.env.DATABASE_URL ?? ''); } catch { url = null; }
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('A valid loopback DATABASE_URL is required for DC-046 database work.');
  }
  return url;
}

export function withDatabase(url, name) {
  const next = new URL(url);
  next.pathname = '/' + name;
  return next;
}

export async function createScratchDatabase(prefix = 'planpal_dc046') {
  const base = loopbackUrl();
  const name = `${prefix}_${randomBytes(6).toString('hex')}`;
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error('Unsafe scratch database name.');
  const admin = new pg.Client({ connectionString: base.href });
  await admin.connect();
  try { await admin.query(`CREATE DATABASE "${name}"`); } finally { await admin.end(); }
  return { name, url: withDatabase(base, name) };
}

export async function dropScratchDatabase(name) {
  if (!/^planpal_dc046_[a-z0-9_]+$/.test(name)) throw new Error('Refusing to drop a database that is not a DC-046 scratch database.');
  const admin = new pg.Client({ connectionString: loopbackUrl().href });
  await admin.connect();
  try {
    // DC-074: wait (up to 10 s) for the suite's own pools to finish closing. FORCE terminates any connection still open,
    // and a pg client that is closing has no error listener left, so the termination surfaced as an uncaught error and
    // failed suites whose tests had all passed (seen intermittently in usage, entitlements and org-budgets).
    for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
      const open = (await admin.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [name])).rows[0].n;
      if (open === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally { await admin.end(); }
}

/**
 * Runs the repository migration runner against a scratch URL. With `through` (for example '003'),
 * only migrations up to that numeric prefix are applied, using a temporary copy of the
 * migrations directory, so a "before" schema can be built without editing the runner.
 */
export function migrate(url, { through } = {}) {
  let cwd = root, temp;
  if (through) {
    temp = mkdtempSync(path.join(tmpdir(), 'planpal-dc046-'));
    mkdirSync(path.join(temp, 'db/migrations'), { recursive: true });
    for (const file of readdirSync(path.join(root, 'db/migrations'))) {
      if (/^\d{3}_.*\.sql$/.test(file) && file.slice(0, 3) <= through) copyFileSync(path.join(root, 'db/migrations', file), path.join(temp, 'db/migrations', file));
    }
    cwd = temp;
  }
  try {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/db/migrate.mjs')], {
      cwd, env: { ...process.env, DATABASE_URL: url.href }, encoding: 'utf8', windowsHide: true, timeout: 180000,
    });
    if (result.status !== 0) throw new Error('Migration runner failed for the scratch database.');
  } finally { if (temp) rmSync(temp, { recursive: true, force: true }); }
}
