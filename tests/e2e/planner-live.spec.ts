// DC-018 acceptance against the real stack: the built API server (apps/api/dist/server.js) and
// PostgreSQL, with no /api stand-in. Only the identity provider is local: a small server that
// signs ES256 tokens and answers the Supabase endpoints the API calls (JWKS, /auth/v1/user and
// the session RPC), so the API's own token verification runs unchanged.
// Needs DATABASE_URL on a loopback PostgreSQL (CI sets it) and a prior `npm run build`.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { expect, test, type Page } from '@playwright/test';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
// @ts-expect-error The contracts package is plain JavaScript without type declarations.
import { createValidator } from '../../packages/contracts/src/validation.mjs';

type Operation = 'getSchedule' | 'createBlock' | 'patchBlock' | 'deleteBlock' | 'listAvailability' | 'createAvailability' | 'deleteAvailability';
type Contract = { response(operation: Operation, status: number, body: unknown, context: unknown): { valid: boolean; errors?: unknown } };

const TIMEZONE = 'Europe/Istanbul'; // UTC+03:00 all year
const owner = randomUUID();
const sessionId = randomUUID();
const apiPort = /^\d+$/.test(process.env.API_PORT ?? '') ? Number(process.env.API_PORT) : 3001; // the port Vite proxies /api to
const apiEntry = path.resolve('apps/api/dist/server.js');
const databaseUrl = process.env.DATABASE_URL;
const contract = createValidator(Ajv2020, formats) as Contract;

test.describe.configure({ mode: 'serial' });
// Locally without PostgreSQL the file is skipped; in CI a missing database is a failure.
test.skip(!databaseUrl && !process.env.CI, 'Set DATABASE_URL to a loopback PostgreSQL to run the live planner test.');

let admin: pg.Client | undefined;
let databaseName: string | undefined;
let database: pg.Client | undefined;
let identity: Server | undefined;
let api: ChildProcess | undefined;
let apiOutput = '';
let issuer = '';
let token = '';
const identityCalls: string[] = [];

// The next Monday in the profile time zone, so every block is in the future whatever day the test runs.
function nextWeek() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7 - ((date.getUTCDay() + 6) % 7));
  const iso = date.toISOString().slice(0, 10);
  const label = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  return { iso, label };
}
const instant = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+03:00`).toISOString();

async function startIdentity() {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'dc018-live', alg: 'ES256', use: 'sig' };
  identity = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    identityCalls.push(`${request.method} ${url.pathname}`);
    const send = (status: number, body: unknown) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(body)); };
    const bearer = request.headers.authorization === `Bearer ${token}`;
    if (request.method === 'GET' && url.pathname === '/auth/v1/.well-known/jwks.json') return send(200, { keys: [jwk] });
    if (request.method === 'GET' && url.pathname === '/auth/v1/user') {
      return bearer ? send(200, { id: owner, email_confirmed_at: '2026-01-01T00:00:00Z', is_anonymous: false }) : send(401, {});
    }
    if (request.method === 'POST' && url.pathname === '/rest/v1/rpc/planpal_session_active') return bearer ? send(200, true) : send(401, {});
    return send(404, {});
  });
  await new Promise<void>((resolve) => identity!.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(identity.address() as AddressInfo).port}`;
  token = await new SignJWT({ role: 'authenticated', session_id: sessionId, is_anonymous: false })
    .setProtectedHeader({ alg: 'ES256', kid: jwk.kid }).setSubject(owner).setIssuer(`${issuer}/auth/v1`)
    .setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(privateKey);
}

async function startDatabase() {
  const url = new URL(databaseUrl ?? '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('A loopback database is required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  databaseName = 'planpal_dc018_e2e_' + randomUUID().replaceAll('-', '');
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  url.pathname = '/' + databaseName;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url.href }, windowsHide: true });
  if (migration.status !== 0) throw new Error(`Migration failed.\n${String(migration.stderr)}`);
  database = new pg.Client({ connectionString: url.href });
  await database.connect();
  return url.href;
}

async function startApi(isolatedUrl: string) {
  if (!existsSync(apiEntry)) throw new Error('apps/api/dist/server.js is missing: run `npm run build` first.');
  api = spawn(process.execPath, [apiEntry], {
    env: { ...process.env, NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: String(apiPort), DATABASE_URL: isolatedUrl,
      SUPABASE_URL: issuer, SUPABASE_PUBLISHABLE_KEY: 'dc018-live-publishable-key', ALLOWED_ORIGINS: 'http://127.0.0.1:5173' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  api.stdout?.on('data', (chunk) => { apiOutput += chunk.toString(); });
  api.stderr?.on('data', (chunk) => { apiOutput += chunk.toString(); });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (api.exitCode !== null) throw new Error(`The API exited before the test started.\n${apiOutput}`);
    try { if ((await fetch(`http://127.0.0.1:${apiPort}/health/ready`)).ok) return; } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for the API.\n${apiOutput}`);
}

// Seed through the real API, as the app itself would.
async function call(method: string, route: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:${apiPort}/api/v1${route}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`${method} ${route} returned ${response.status}: ${await response.text()}`);
  return response.status === 204 ? undefined : response.json();
}

test.beforeAll(async () => {
  await startIdentity();
  await startApi(await startDatabase());
  const profile = await call('GET', '/me') as { version: number };
  await call('PATCH', '/me', { expected_version: profile.version, timezone: TIMEZONE });
  await call('POST', '/tasks', { title: 'Write report', duration_minutes: 30 });
});

test.afterAll(async () => {
  if (api && api.exitCode === null) {
    const exited = new Promise((resolve) => api!.once('exit', resolve));
    api.kill();
    await exited;
  }
  await database?.end();
  if (databaseName) await admin?.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  await admin?.end();
  await new Promise((resolve) => (identity ? identity.close(resolve) : resolve(undefined)));
});

// Every planner response from the real API is checked against the DC-002 contract on its way to the page.
async function watchContract(page: Page) {
  const violations: unknown[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const parts = new URL(request.url()).pathname.split('/').filter(Boolean);
    const response = await route.fetch();
    const kind = `${request.method()} ${parts[2]}${parts.length > 3 ? '/{id}' : ''}`;
    const operation = ({
      'GET schedule': 'getSchedule', 'POST schedule': 'createBlock', 'PATCH schedule/{id}': 'patchBlock', 'DELETE schedule/{id}': 'deleteBlock',
      'GET availability': 'listAvailability', 'POST availability': 'createAvailability', 'DELETE availability/{id}': 'deleteAvailability',
    } as Record<string, Operation>)[kind];
    if (operation) {
      const text = await response.text();
      const result = contract.response(operation, response.status(), text ? JSON.parse(text) : undefined, { timezone: TIMEZONE });
      if (!result.valid) violations.push({ operation, status: response.status(), errors: result.errors });
    }
    await route.fulfill({ response });
  });
  return () => expect(violations).toEqual([]);
}

async function signIn(page: Page) {
  // The browser's auth client gets the token the API verifies; the API itself is not stubbed.
  await page.route('https://dc007-auth.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('https://dc007-auth.example.test/auth/v1/token**', (route) => {
    const now = Math.floor(Date.now() / 1000);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, refresh_token: 'dc018-live-refresh', token_type: 'bearer',
      expires_in: 3600, expires_at: now + 3600, user: { id: owner, email: 'planner-live@example.test', aud: 'authenticated', role: 'authenticated' } }) });
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('planner-live@example.test');
  await page.getByLabel('Password', { exact: true }).fill('planner-live-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /signed in/ })).toBeVisible();
}

const savedBlocks = async () => (await database!.query(
  'SELECT b.start_at, b.end_at, b.source, b.locked FROM schedule_blocks b JOIN tasks t ON t.id = b.task_id WHERE t.title = $1', ['Write report'])).rows as
  Array<{ start_at: Date; end_at: Date; source: string; locked: boolean }>;

test('real API and database: create, move and unschedule a block, and each change survives a reload', async ({ page }) => {
  const shots = process.env.PLANNER_SCREENSHOT_DIR;
  if (shots) await mkdir(shots, { recursive: true });
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `dc-018-live-${name}.png`), fullPage: true }); };
  const week = nextWeek();
  const assertContract = await watchContract(page);
  await signIn(page);

  const openWeek = async () => {
    await page.goto('/schedule');
    await expect(page.getByText(`Times are shown in ${TIMEZONE} (UTC+03:00).`)).toBeVisible();
    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(page.getByRole('heading', { name: new RegExp(`^Week of ${week.label}`) })).toBeVisible();
  };
  const block = () => page.getByRole('listitem', { name: week.label }).locator('.planner-block');
  await openWeek();

  const availability = page.getByRole('form', { name: 'Add availability' });
  await availability.getByLabel('Date').fill(week.iso);
  await availability.getByLabel('From').fill('09:00');
  await availability.getByLabel('To').fill('12:00');
  await availability.getByRole('button', { name: 'Add availability' }).click();
  await expect(page.getByRole('listitem', { name: week.label })).toContainText('Available 09:00–12:00');

  // Create.
  await page.getByRole('button', { name: 'Schedule Write report' }).click();
  const form = page.getByRole('form', { name: 'Schedule Write report' });
  await form.getByLabel('Date').fill(week.iso);
  await form.getByLabel('Start time').fill('09:30');
  await expect(form.getByText('Ends 10:00 (30 min).')).toBeVisible();
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(block()).toContainText(`${week.label} 09:30–10:00`);
  expect(await savedBlocks()).toEqual([{ start_at: new Date(instant(week.iso, '09:30')), end_at: new Date(instant(week.iso, '10:00')), source: 'manual', locked: true }]);
  await page.reload();
  await openWeek();
  await expect(block()).toContainText(`${week.label} 09:30–10:00`);
  await shot('1-created');

  // Move.
  await page.getByRole('button', { name: 'Move Write report' }).click();
  const move = page.getByRole('form', { name: 'Move Write report' });
  await move.getByLabel('Start time').fill('11:00');
  await move.getByRole('button', { name: 'Move block' }).click();
  await expect(block()).toContainText(`${week.label} 11:00–11:30`);
  expect(await savedBlocks()).toEqual([{ start_at: new Date(instant(week.iso, '11:00')), end_at: new Date(instant(week.iso, '11:30')), source: 'manual', locked: true }]);
  await page.reload();
  await openWeek();
  await expect(block()).toContainText(`${week.label} 11:00–11:30`);
  await shot('2-moved');

  // Unschedule: the task goes back to the list, nothing is left behind.
  await page.getByRole('button', { name: 'Unschedule Write report' }).click();
  await expect(block()).toHaveCount(0);
  expect(await savedBlocks()).toEqual([]);
  await page.reload();
  await openWeek();
  await expect(block()).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Schedule Write report' })).toBeVisible();
  await shot('3-unscheduled');

  // The API really verified the signed token with the identity provider on each request.
  expect(identityCalls).toContain('GET /auth/v1/.well-known/jwks.json');
  expect(identityCalls).toContain('POST /rest/v1/rpc/planpal_session_active');
  assertContract();
});
