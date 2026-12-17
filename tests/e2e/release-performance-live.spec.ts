// DC-031 performance sample for the Section 12 reliability gate:
//   ordinary API p95 < 800 ms over at least 30 sampled requests with 100 tasks,
//   local UI interactions < 200 ms, external model latency excluded and reported separately.
// The real built API on a fresh migrated PostgreSQL (live-stack.ts). The identity provider and the
// OpenAI endpoint are LOCAL stand-ins on 127.0.0.1, so no number here includes a real provider.
// Opt-in: it measures the machine it runs on, so it is not part of the ordinary CI e2e run.
//   DC031_PERF_SAMPLE=1 DC031_PERF_OUT=<file.json> npm run test:e2e -- release-performance-live
// The thresholds below are the Section 12 values; do not change them here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem, release, platform, arch } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, test } from '@playwright/test';
// @ts-expect-error untyped DC-029 loopback stand-ins
import { fakeOpenAI } from '../fixtures/security/fakes.mjs';
import { instant, nextWeek, requireDatabase, startLiveStack, type LiveStack } from './live-stack';

const API_P95_MS = 800;
const UI_MS = 200;
const TASKS = 100;
const SAMPLES = 30;
const WARMUP = 3;

type Stats = { n: number; p50: number; p95: number; max: number; mean: number };
const round = (value: number) => Math.round(value * 10) / 10;
function stats(values: number[]): Stats {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!; // nearest rank
  return { n: sorted.length, p50: round(rank(0.5)), p95: round(rank(0.95)), max: round(sorted.at(-1)!), mean: round(sorted.reduce((a, b) => a + b, 0) / sorted.length) };
}

requireDatabase();
test.skip(!process.env.DC031_PERF_SAMPLE, 'Set DC031_PERF_SAMPLE=1 to record the DC-031 performance sample.');
test.describe.configure({ mode: 'serial' });

test('DC-031 performance sample: 100 tasks, API p95 and local UI interactions', async ({ page, browserName }) => {
  test.setTimeout(600_000);
  const openai = await fakeOpenAI();
  let stack: LiveStack | undefined;
  try {
    stack = await startLiveStack('dc031', { env: (owner) => ({
      OPENAI_API_KEY: 'test-only-key', OPENAI_BASE_URL: openai.url, OPENAI_MODEL_ID: 'test-model',
      COMMANDS_ENABLED: 'true', COMMANDS_ALLOWED_OWNERS: owner,
    }) });
    const s = stack;
    const week = nextWeek();
    const range = `from=${encodeURIComponent(instant(week.iso, '00:00'))}&to=${encodeURIComponent(instant(week.day(6).iso, '23:59'))}`;

    // Dataset: 100 open tasks of 30 minutes, working hours on five days.
    type Task = { id: string; version: number };
    const tasks: Task[] = [];
    for (let index = 0; index < TASKS; index++) tasks.push(await s.call<Task>('POST', '/tasks', { title: `Sample task ${String(index).padStart(3, '0')}`, duration_minutes: 30 }));
    for (let day = 0; day < 5; day++) await s.call('POST', '/availability', { start_at: instant(week.day(day).iso, '09:00'), end_at: instant(week.day(day).iso, '17:00') });
    const [counted] = await s.query<{ count: string }>('SELECT count(*) FROM tasks');
    expect(Number(counted?.count)).toBe(TASKS);

    // Each operation: one first call (recorded as "first"), WARMUP discarded calls, SAMPLES measured calls.
    const api: Record<string, { first: number; samples: number[] }> = {};
    const time = async (run: () => Promise<unknown>) => { const start = performance.now(); await run(); return performance.now() - start; };
    async function sample(name: string, run: (index: number) => Promise<unknown>, total = SAMPLES) {
      const first = await time(() => run(0));
      for (let index = 1; index <= WARMUP; index++) await run(index);
      const samples: number[] = [];
      for (let index = 0; index < total; index++) samples.push(await time(() => run(WARMUP + 1 + index)));
      api[name] = { first: round(first), samples };
    }
    const pick = (index: number) => tasks[index % TASKS]!;
    await sample('GET /me', () => s.call('GET', '/me'));
    await sample('GET /tasks (first page, limit 50)', () => s.call('GET', '/tasks?limit=50'));
    await sample('GET /tasks?q= (search)', (i) => s.call('GET', `/tasks?q=${encodeURIComponent(`task ${String(i % TASKS).padStart(3, '0')}`)}`));
    await sample('GET /tasks/{id}', (i) => s.call('GET', `/tasks/${pick(i).id}`));
    await sample('GET /lists', () => s.call('GET', '/lists'));
    await sample('GET /availability (week)', () => s.call('GET', `/availability?${range}`));
    await sample('GET /schedule (week)', () => s.call('GET', `/schedule?${range}`));
    // Each write touches a task no other write touched (indexes 0-33 and 40-73), so creation versions stay current.
    await sample('PATCH /tasks/{id}/priority', async (i) => {
      const task = pick(i);
      await s.call('PATCH', `/tasks/${task.id}/priority`, { expected_version: task.version, quadrant: i % 2 ? 'Q1' : 'Q2' });
    });
    await sample('PATCH /tasks/{id}', async (i) => {
      const task = pick(40 + i);
      const updated = await s.call<Task>('PATCH', `/tasks/${task.id}`, { expected_version: task.version, notes: `edit ${i}` });
      task.version = updated.version;
    });
    const extra: Task[] = [];
    await sample('POST /tasks', async (i) => { extra.push(await s.call<Task>('POST', '/tasks', { title: `Extra task ${i}`, duration_minutes: 15 })); });
    await sample('DELETE /tasks/{id}', async (i) => { const task = extra[i]!; await s.call('DELETE', `/tasks/${task.id}?expected_version=${task.version}`); });
    const plan = { from: instant(week.iso, '00:00'), to: instant(week.day(4).iso, '23:59'), include_Q3: false, include_Q4: false, replan_task_ids: [] };
    await sample('POST /plans (preview, 100 tasks)', () => s.call('POST', '/plans', plan));

    // Provider-backed: the command interpreter against the local OpenAI stand-in. The per-owner
    // limit is 10 a minute, so this is a small separate sample; it shows API overhead around a
    // provider call, not model latency.
    const provider: number[] = [];
    for (let index = 0; index < 5; index++) provider.push(await time(() => s.call('POST', '/commands/interpret', { text: `remind me about sample ${index}` })));

    // Server-side handling time from the API's own access log (route template, ms).
    const access = s.logs().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as { route: string; method: string; status: number; ms: number });
    const serverMs = (method: string, route: string) => stats(access.filter((line) => line.method === method && line.route === route && line.status < 400).map((line) => line.ms));

    // Local UI interactions on the task list with 100 tasks. Two measures per interaction:
    // wall time seen by the test (includes browser-automation round trips: an upper bound) and
    // the browser's Event Timing duration (input to next paint; only reported when >= 16 ms).
    await page.addInitScript(() => {
      const events: { name: string; duration: number }[] = [];
      (window as unknown as { __dc031: typeof events }).__dc031 = events;
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) events.push({ name: entry.name, duration: entry.duration }); })
        .observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
    });
    await s.open(page, {});
    const loadRequests: string[] = [];
    const failedRequests: string[] = [];
    const routeOf = (url: string) => new URL(url).pathname.replace(/[0-9a-f-]{36}/g, '{id}');
    page.on('request', (request) => { if (request.url().includes('/api/v1/')) loadRequests.push(`${request.method()} ${routeOf(request.url())}`); });
    page.on('requestfailed', (request) => { if (request.url().includes('/api/v1/')) failedRequests.push(`${request.method()} ${routeOf(request.url())}: ${request.failure()?.errorText ?? 'failed'}`); });
    const loadStart = performance.now();
    await page.goto('/tasks');
    await expect(page.getByRole('button', { name: 'New task' })).toBeVisible();
    await expect(page.getByText('Sample task 000')).toBeVisible({ timeout: 60_000 });
    const listReady = round(performance.now() - loadStart);
    const listRequests = loadRequests.length;
    const listRequestKinds = Object.fromEntries([...new Set(loadRequests)].map((kind) => [kind, loadRequests.filter((item) => item === kind).length]));
    const ui: Record<string, number[]> = { 'open New task drawer': [], 'close drawer (Escape)': [], 'type one character in Title': [], 'Load more (25 rows, no request)': [] };
    const drawer = page.getByRole('dialog');
    for (let rep = 0; rep < 10; rep++) {
      ui['open New task drawer']!.push(await time(async () => { await page.getByRole('button', { name: 'New task' }).click(); await expect(drawer).toBeVisible(); }));
      const title = drawer.getByLabel('Title');
      const before = await title.inputValue(); // the editor keeps an unsaved draft between opens
      ui['type one character in Title']!.push(await time(async () => { await title.press('End'); await title.press('a'); await expect(title).toHaveValue(`${before}a`); }));
      ui['close drawer (Escape)']!.push(await time(async () => { await page.keyboard.press('Escape'); await expect(drawer).toBeHidden(); }));
    }
    const requestsBefore: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/api/v1/')) requestsBefore.push(request.url()); });
    const more = page.getByRole('button', { name: 'Load more' });
    for (let rep = 0; rep < 3 && await more.isVisible(); rep++) {
      const rows = await page.getByText(/^Sample task \d{3}$/).count();
      ui['Load more (25 rows, no request)']!.push(await time(async () => { await more.click(); await expect(page.getByText(/^Sample task \d{3}$/)).not.toHaveCount(rows); }));
    }
    const eventTiming = await page.evaluate(() => (window as unknown as { __dc031: { name: string; duration: number }[] }).__dc031);

    const browserVersion = page.context().browser()?.version() ?? 'unknown';
    const pg = (await s.query<{ server_version: string }>('SHOW server_version'))[0]!.server_version;
    const apiResults = Object.fromEntries(Object.entries(api).map(([name, value]) => [name, { first_ms: value.first, ...stats(value.samples) }]));
    const allOrdinary = Object.values(api).flatMap((value) => value.samples);
    const uiResults = Object.fromEntries(Object.entries(ui).filter(([, values]) => values.length).map(([name, values]) => [name, stats(values)]));
    const uiWorst = Math.max(...Object.values(uiResults).map((value) => value.p95));
    const eventWorst = eventTiming.length ? Math.max(...eventTiming.map((entry) => entry.duration)) : 0;
    const result = {
      ticket: 'DC-031', measured_at: new Date().toISOString(),
      conditions: {
        dataset: `${TASKS} open tasks (30 min each) for one owner, 5 availability windows; POST/DELETE samples add and remove ${SAMPLES + WARMUP + 1} extra tasks`,
        api: 'built API (apps/api/dist/server.js, NODE_ENV=test) on 127.0.0.1, access log on',
        database: `local PostgreSQL ${pg} on 127.0.0.1, fresh database with every migration`,
        identity: 'local Supabase stand-in on 127.0.0.1; each API request verifies the token against it (loopback round trip included, real Supabase latency NOT included)',
        model_provider: 'local OpenAI stand-in on 127.0.0.1 that answers at once; real model latency NOT measured (no paid provider calls are authorized)',
        network: 'none: client, API, database and stand-ins on one machine',
        warm_cold: `per operation: first call reported as first_ms (process already warm from setup requests), then ${WARMUP} discarded warm-up calls, then ${SAMPLES} sequential measured calls; client-side wall time with keep-alive fetch`,
        machine: { platform: `${platform()} ${release()} ${arch()}`, cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length, memory_gb: Math.round(totalmem() / 2 ** 30), node: process.version },
        browser: `${browserName} ${browserVersion}`,
      },
      thresholds: { ordinary_api_p95_ms: API_P95_MS, local_ui_ms: UI_MS, min_samples: SAMPLES, tasks: TASKS },
      api: apiResults,
      api_all_ordinary: stats(allOrdinary),
      api_server_ms: {
        'GET /api/v1/tasks': serverMs('GET', '/api/v1/tasks'), 'PATCH /api/v1/tasks/:id': serverMs('PATCH', '/api/v1/tasks/:id'),
        'POST /api/v1/plans': serverMs('POST', '/api/v1/plans'), 'POST /api/v1/commands/interpret': serverMs('POST', '/api/v1/commands/interpret'),
      },
      provider_stand_in: { 'POST /commands/interpret (stand-in model)': stats(provider), note: 'API + stand-in round trip only; excluded from the ordinary API gate' },
      ui: { list_ready_ms: listReady, list_load_api_requests: listRequests, list_load_request_kinds: listRequestKinds, failed_api_requests: failedRequests, interactions: uiResults, event_timing_entries_ge_16ms: eventTiming.length, event_timing_worst_ms: eventWorst, api_requests_during_load_more: requestsBefore.length,
        note: 'wall time includes Playwright command round trips, so it is an upper bound on the interaction itself' },
      gates: {
        api_p95: { worst_operation_p95_ms: Math.max(...Object.values(apiResults).map((value) => value.p95)), all_ordinary_p95_ms: stats(allOrdinary).p95, pass: Object.values(apiResults).every((value) => value.p95 < API_P95_MS && value.n >= SAMPLES) },
        ui: { worst_interaction_p95_ms: uiWorst, event_timing_worst_ms: eventWorst, pass: uiWorst < UI_MS && eventWorst < UI_MS },
      },
    };
    const out = process.env.DC031_PERF_OUT ?? path.join('test-results', 'dc031-performance.json');
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
    // Written first, then enforced: a missed threshold fails this spec and blocks the release.
    expect(Object.keys(uiResults)).toEqual(expect.arrayContaining(['open New task drawer', 'close drawer (Escape)', 'type one character in Title']));
    expect(result.gates.api_p95.pass, `ordinary API p95 must stay under ${API_P95_MS} ms`).toBe(true);
    expect(result.gates.ui.pass, `local UI interactions must stay under ${UI_MS} ms`).toBe(true);
  } finally {
    await stack?.stop();
    await openai.close();
  }
});
