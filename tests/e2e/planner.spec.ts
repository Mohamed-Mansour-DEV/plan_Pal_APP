import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { expect, test, type Page, type Route } from '@playwright/test';
// @ts-expect-error DC-002 publishes its validator as an untyped ES module.
import { createValidator } from '../../packages/contracts/src/validation.mjs';

const owner = '10000000-0000-4000-8000-000000000188';
const sessionId = '10000000-0000-4000-8000-000000000189';
const TODAY = '2026-12-16T10:00:00.000Z'; // Wednesday; the planner week is Mon 14 to Sun 20 December
const MINUTE = 60_000;

type Task = { id: string; version: number; title: string; duration_minutes: number | null; due_at: string | null; status: 'open' | 'completed' };
type Block = { id: string; owner_id: string; version: number; task_id: string; start_at: string; end_at: string; source: 'manual' | 'auto'; locked: boolean };
type Window = { id: string; owner_id: string; version: number; start_at: string; end_at: string };

// Istanbul is UTC+03:00 all year, so 09:00 local is 06:00Z.
const at = (day: number, hhmm: string) => `2026-12-${String(day).padStart(2, '0')}T${String(Number(hhmm.slice(0, 2)) - 3).padStart(2, '0')}:${hhmm.slice(3)}:00.000Z`;
const id = (n: number) => `10000000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`;
const task = (n: number, title: string, extra: Partial<Task> = {}): Task => ({ id: id(n), version: 1, title, duration_minutes: 30, due_at: null, status: 'open', ...extra });

const error = (code: string, message: string) => JSON.stringify({ error: { code, message, requestId: 'test-request' } });

type Operation = 'listAvailability' | 'createAvailability' | 'deleteAvailability' | 'getSchedule' | 'createBlock' | 'patchBlock' | 'deleteBlock';
type Contract = {
  request(operation: Operation, input: { params?: unknown; query?: unknown; body?: unknown }, context: { timezone: string }): { valid: boolean; errors?: unknown };
  response(operation: Operation, status: number, body: unknown, context: { timezone: string }): { valid: boolean; errors?: unknown };
};
// The DC-002 contract is the judge of every request the page sends and every response the fake returns.
const contract = createValidator(Ajv2020, formats) as Contract;
const context = { timezone: 'Europe/Istanbul' };
const digits = (query: Record<string, string>) => Object.fromEntries(Object.entries(query).map(([k, v]) => [k, /^\d+$/.test(v) ? Number(v) : v])); // as the API route does

/** An in-memory API that applies the same rules as DC-014 and DC-015, so the page is exercised end to end. */
async function setUp(page: Page, seed: { tasks?: Task[]; windows?: Array<[number, string, string]>; blocks?: Array<[number, string, string, string]>; availabilityDelayMs?: number } = {}) {
  const tasks = new Map((seed.tasks ?? []).map((t) => [t.id, t]));
  const windows = new Map<string, Window>();
  const blocks = new Map<string, Block>();
  const violations: unknown[] = [];
  let scheduleVersion = 1;
  let counter = 0;
  const next = () => id(500 + ++counter);
  for (const [day, from, to] of seed.windows ?? []) { const w = { id: next(), owner_id: owner, version: 1, start_at: at(day, from), end_at: at(day, to) }; windows.set(w.id, w); }
  for (const [day, taskId, from, to] of seed.blocks ?? []) {
    const b = { id: next(), owner_id: owner, version: 1, task_id: taskId, start_at: at(day, from), end_at: at(day, to), source: 'manual' as const, locked: true };
    blocks.set(b.id, b);
  }
  const t = (value: string) => Date.parse(value);
  const overlap = (a: { start_at: string; end_at: string }, from: string, to: string) => t(a.start_at) < t(to) && t(a.end_at) > t(from);
  const checkRequest = (operation: Operation, input: { params?: unknown; query?: unknown; body?: unknown }) => {
    const result = contract.request(operation, input, context);
    if (!result.valid) violations.push({ operation, input, errors: result.errors });
    return result.valid;
  };
  const reply = (route: Route, operation: Operation, status: number, body?: unknown) => {
    const result = contract.response(operation, status, body, context);
    if (!result.valid) violations.push({ operation, status, body, errors: result.errors });
    return route.fulfill(status === 204 ? { status } : { status, contentType: 'application/json', body: JSON.stringify(body) });
  };
  const fail = (route: Route, operation: Operation, status: number, code: string, message: string) =>
    reply(route, operation, status, JSON.parse(error(code, message)));
  const invalid = (route: Route, operation: Operation) => fail(route, operation, 422, 'VALIDATION_ERROR', 'Invalid request.');

  // Same order of checks as validatePlacement in apps/api/src/modules/domain/schedule.ts.
  const placement = (taskId: string, start: string, end: string, late: boolean | undefined): [string, string] | null => {
    const found = tasks.get(taskId)!;
    if (found.duration_minutes === null || t(end) !== t(start) + found.duration_minutes * MINUTE) return ['TIME_CONFLICT', 'Set a task duration matching the block.'];
    if (![...windows.values()].some((w) => t(w.start_at) <= t(start) && t(w.end_at) >= t(end))) return ['TIME_CONFLICT', 'The block must fit inside one availability window.'];
    if ([...blocks.values()].some((b) => b.task_id !== taskId && overlap(b, start, end))) return ['TIME_CONFLICT', 'The block overlaps another task.'];
    if (found.due_at && t(end) > t(found.due_at) && !late) return ['TIME_CONFLICT', 'Acknowledge scheduling after the deadline.'];
    return null;
  };

  await page.clock.setFixedTime(new Date(TODAY));
  await page.route('https://dc007-auth.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('https://dc007-auth.example.test/auth/v1/token**', async (route) => {
    const now = Math.floor(Date.now() / 1000);
    const token = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' +
      btoa(JSON.stringify({ sub: owner, session_id: sessionId, aud: 'authenticated', exp: now + 3600 })) + '.test-signature';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: token, refresh_token: 'planner-test-refresh', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
      user: { id: owner, email: 'planner@example.test', aud: 'authenticated', role: 'authenticated' } }) });
  });
  const plain = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/v1/identity/session', (route) => route.fulfill(plain({ owner_id: owner, session_id: sessionId })));
  await page.route('**/api/v1/me', (route) => route.fulfill(plain({ owner_id: owner, version: 1, timezone: 'Europe/Istanbul', goals: [], responsibilities: [], context_version: 1, planning_gap_minutes: 0 })));
  await page.route('**/api/v1/tasks**', (route) => {
    const parts = new URL(route.request().url()).pathname.split('/').filter(Boolean);
    if (parts.length === 3) return route.fulfill(plain({ items: [...tasks.values()].map((x) => ({ ...x })), nextCursor: null }));
    const found = tasks.get(parts[3]!);
    if (!found) return route.fulfill({ status: 404, contentType: 'application/json', body: error('NOT_FOUND', 'Resource not found.') });
    const block = [...blocks.values()].find((b) => b.task_id === found.id) ?? null;
    return route.fulfill(plain({ task: found, classification: null, block }));
  });

  await page.route('**/api/v1/availability**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const parts = url.pathname.split('/').filter(Boolean);
    const query = digits(Object.fromEntries(url.searchParams));
    if (request.method() === 'GET') {
      if (seed.availabilityDelayMs) await new Promise((resolve) => setTimeout(resolve, seed.availabilityDelayMs));
      if (!checkRequest('listAvailability', { query })) return invalid(route, 'listAvailability');
      const { from, to } = query as { from: string; to: string };
      return reply(route, 'listAvailability', 200, { items: [...windows.values()].filter((w) => overlap(w, from, to)).sort((a, b) => t(a.start_at) - t(b.start_at)) });
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { start_at: string; end_at: string };
      if (!checkRequest('createAvailability', { body })) return invalid(route, 'createAvailability');
      if ([...windows.values()].some((w) => overlap(w, body.start_at, body.end_at))) return fail(route, 'createAvailability', 409, 'TIME_CONFLICT', 'Availability conflicts with a window or saved block.');
      const w = { id: next(), owner_id: owner, version: 1, ...body };
      windows.set(w.id, w); scheduleVersion += 1;
      return reply(route, 'createAvailability', 201, w);
    }
    if (!checkRequest('deleteAvailability', { params: { id: parts[3] }, query })) return invalid(route, 'deleteAvailability');
    const found = windows.get(parts[3]!);
    if (!found) return fail(route, 'deleteAvailability', 404, 'NOT_FOUND', 'Resource not found.');
    if (found.version !== query.expected_version) return fail(route, 'deleteAvailability', 409, 'VERSION_CONFLICT', 'Resource version has changed.');
    if ([...blocks.values()].some((b) => overlap(b, found.start_at, found.end_at))) return fail(route, 'deleteAvailability', 409, 'TIME_CONFLICT', 'Availability conflicts with a window or saved block.');
    windows.delete(found.id); scheduleVersion += 1;
    return reply(route, 'deleteAvailability', 204);
  });

  await page.route('**/api/v1/schedule**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const parts = url.pathname.split('/').filter(Boolean);
    const query = digits(Object.fromEntries(url.searchParams));
    if (request.method() === 'GET') {
      if (!checkRequest('getSchedule', { query })) return invalid(route, 'getSchedule');
      const { from, to } = query as { from: string; to: string };
      return reply(route, 'getSchedule', 200, { schedule_version: scheduleVersion, items: [...blocks.values()].filter((b) => overlap(b, from, to)).sort((a, b) => t(a.start_at) - t(b.start_at)) });
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as { task_id: string; start_at: string; end_at: string; expected_task_version: number; expected_schedule_version: number; late_acknowledged?: boolean };
      if (!checkRequest('createBlock', { body })) return invalid(route, 'createBlock');
      const found = tasks.get(body.task_id);
      if (!found) return fail(route, 'createBlock', 404, 'NOT_FOUND', 'Resource not found.');
      if (found.version !== body.expected_task_version || scheduleVersion !== body.expected_schedule_version) return fail(route, 'createBlock', 409, 'VERSION_CONFLICT', 'Resource version has changed.');
      const refused = placement(body.task_id, body.start_at, body.end_at, body.late_acknowledged);
      if (refused) return fail(route, 'createBlock', 409, ...refused);
      if ([...blocks.values()].some((b) => b.task_id === body.task_id)) return fail(route, 'createBlock', 409, 'TIME_CONFLICT', 'The task already has a block.');
      const b = { id: next(), owner_id: owner, version: 1, task_id: body.task_id, start_at: body.start_at, end_at: body.end_at, source: 'manual' as const, locked: true };
      blocks.set(b.id, b); scheduleVersion += 1;
      return reply(route, 'createBlock', 201, b);
    }
    const block = blocks.get(parts[3]!);
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON() as { expected_version: number; expected_task_version: number; expected_schedule_version: number; start_at: string; end_at: string; late_acknowledged?: boolean };
      if (!checkRequest('patchBlock', { params: { id: parts[3] }, body })) return invalid(route, 'patchBlock');
      if (!block) return fail(route, 'patchBlock', 404, 'NOT_FOUND', 'Resource not found.');
      const found = tasks.get(block.task_id)!;
      if (block.version !== body.expected_version || scheduleVersion !== body.expected_schedule_version || found.version !== body.expected_task_version) return fail(route, 'patchBlock', 409, 'VERSION_CONFLICT', 'Resource version has changed.');
      const refused = placement(block.task_id, body.start_at, body.end_at, body.late_acknowledged);
      if (refused) return fail(route, 'patchBlock', 409, ...refused);
      Object.assign(block, { start_at: body.start_at, end_at: body.end_at, source: 'manual', version: block.version + 1 }); scheduleVersion += 1;
      return reply(route, 'patchBlock', 200, block);
    }
    if (!checkRequest('deleteBlock', { params: { id: parts[3] }, query })) return invalid(route, 'deleteBlock');
    if (!block) return fail(route, 'deleteBlock', 404, 'NOT_FOUND', 'Resource not found.');
    if (block.version !== query.expected_version || scheduleVersion !== query.expected_schedule_version) return fail(route, 'deleteBlock', 409, 'VERSION_CONFLICT', 'Resource version has changed.');
    blocks.delete(block.id); scheduleVersion += 1;
    return reply(route, 'deleteBlock', 204);
  });

  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('planner@example.test');
  await page.getByLabel('Password', { exact: true }).fill('planner-test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /signed in/ })).toBeVisible();
  await page.goto('/schedule');
  return {
    blocks, windows, tasks,
    // Another device changing the schedule: bumps the version the page last read.
    touchBlocks: () => { scheduleVersion += 1; for (const b of blocks.values()) b.version += 1; },
    // Every request the page sent and every response the fake returned conformed to DC-002.
    assertContract: () => expect(violations).toEqual([]),
  };
}

const day = (page: Page, label: string) => page.getByRole('listitem', { name: label });

test('plan a week: add availability, schedule, move and unschedule, and it survives a reload', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Write report')] });
  await expect(page.getByText('Times are shown in Europe/Istanbul (UTC+03:00).')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Week of Mon 14 Dec – Sun 20 Dec' })).toBeVisible();
  await expect(page.getByText('No availability this week.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Unscheduled tasks/ })).toContainText('1');

  const availability = page.getByRole('form', { name: 'Add availability' });
  await availability.getByLabel('Date').fill('2026-12-14');
  await availability.getByLabel('From').fill('09:00');
  await availability.getByLabel('To').fill('12:00');
  await availability.getByRole('button', { name: 'Add availability' }).click();
  await expect(page.getByText('Mon 14 Dec 09:00–12:00')).toBeVisible();
  await expect(day(page, 'Mon 14 Dec')).toContainText('Available 09:00–12:00');

  await page.getByRole('button', { name: 'Schedule Write report' }).click();
  const form = page.getByRole('form', { name: 'Schedule Write report' });
  await expect(form.getByLabel('Date')).toHaveValue('2026-12-14'); // starts at the first window
  await expect(form.getByLabel('Start time')).toHaveValue('09:00');
  await form.getByLabel('Start time').fill('09:30');
  await expect(form.getByText('Ends 10:00 (30 min).')).toBeVisible();
  await form.getByRole('button', { name: 'Add block' }).click();

  const block = day(page, 'Mon 14 Dec').locator('.planner-block');
  await expect(block).toContainText('Write report');
  await expect(block).toContainText('Mon 14 Dec 09:30–10:00');
  await expect(block).toContainText('Set by you');
  await expect(page.getByText('Every open task has a block.')).toBeVisible();

  await page.reload();
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toContainText('Mon 14 Dec 09:30–10:00');
  await expect(page.getByText('Every open task has a block.')).toBeVisible();

  await page.getByRole('button', { name: 'Move Write report' }).click();
  const move = page.getByRole('form', { name: 'Move Write report' });
  await expect(move.getByLabel('Start time')).toHaveValue('09:30');
  await move.getByLabel('Start time').fill('11:00');
  await move.getByRole('button', { name: 'Move block' }).click();
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toContainText('Mon 14 Dec 11:00–11:30');
  await page.reload();
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toContainText('Mon 14 Dec 11:00–11:30');

  await page.getByRole('button', { name: 'Unschedule Write report' }).click();
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Schedule Write report' })).toBeVisible(); // back in the list: no orphan task
  await expect(page.getByRole('heading', { name: /Unscheduled tasks/ })).toContainText('1');
  api.assertContract();
});

test('everything works from the keyboard, without dragging', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Plan sprint')], windows: [[15, '09:00', '12:00']] });
  const schedule = page.getByRole('button', { name: 'Schedule Plan sprint' });
  await schedule.focus();
  await page.keyboard.press('Enter');
  const form = page.getByRole('form', { name: 'Schedule Plan sprint' });
  await form.getByLabel('Start time').focus();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('1030');
  await page.keyboard.press('Enter'); // submits the form
  await expect(day(page, 'Tue 15 Dec').locator('.planner-block')).toContainText('Tue 15 Dec 10:30–11:00');

  const move = page.getByRole('button', { name: 'Move Plan sprint' });
  await move.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('form', { name: 'Move Plan sprint' })).toBeVisible();
  const form2 = page.getByRole('form', { name: 'Move Plan sprint' });
  await expect(form2.getByLabel('Date')).toBeFocused(); // opening a form moves the keyboard into it
  // Date and time fields have several segments in Chromium, so tab until the form's buttons are reached.
  for (let i = 0; i < 12 && !(await page.getByRole('button', { name: 'Move block' }).evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Move block' })).toBeFocused();
  await page.keyboard.press('Tab'); // Cancel
  await page.keyboard.press('Enter');
  await expect(form2).toHaveCount(0);
  await expect(move).toBeFocused(); // and closing it brings the keyboard back

  const unschedule = page.getByRole('button', { name: 'Unschedule Plan sprint' });
  await unschedule.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Schedule Plan sprint' })).toBeVisible();
  api.assertContract();
});

test('a rejected conflict is readable and changes nothing', async ({ page }) => {
  const api = await setUp(page, {
    tasks: [task(1, 'Existing work'), task(2, 'New work')],
    windows: [[14, '09:00', '12:00']],
    blocks: [[14, id(1), '09:00', '09:30']],
  });
  await page.getByRole('button', { name: 'Schedule New work' }).click();
  const form = page.getByRole('form', { name: 'Schedule New work' });

  await form.getByLabel('Date').fill('2026-12-14');
  await form.getByLabel('Start time').fill('09:15');
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(form.getByRole('alert')).toContainText('That time overlaps another block. Pick a free time.');

  await form.getByLabel('Start time').fill('13:00');
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(form.getByRole('alert')).toContainText('The block must fit inside one availability window.');
  expect([...api.blocks.values()]).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Schedule New work' })).toBeVisible(); // still unscheduled, nothing lost

  await form.getByLabel('Start time').fill('10:00');
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toHaveCount(2);
  api.assertContract();
});

test('availability that still holds a block cannot be removed, and the reason is shown', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Held work')], windows: [[14, '09:00', '12:00'], [15, '09:00', '10:00']], blocks: [[14, id(1), '09:00', '09:30']] });
  await page.getByRole('button', { name: 'Remove availability Mon 14 Dec 09:00 to 12:00' }).click();
  await expect(page.getByRole('region', { name: 'Availability' }).getByRole('alert')).toContainText('Unschedule it first.');
  await expect(page.getByText('Mon 14 Dec 09:00–12:00')).toBeVisible();

  await page.getByRole('button', { name: 'Remove availability Tue 15 Dec 09:00 to 10:00' }).click();
  await expect(page.getByText('Tue 15 Dec 09:00–10:00')).toHaveCount(0);

  const availability = page.getByRole('form', { name: 'Add availability' });
  await availability.getByLabel('Date').fill('2026-12-14');
  await availability.getByLabel('From').fill('11:00');
  await availability.getByLabel('To').fill('13:00');
  await availability.getByRole('button', { name: 'Add availability' }).click();
  await expect(page.getByRole('region', { name: 'Availability' }).getByRole('alert')).toContainText('overlaps another availability window');
  await availability.getByLabel('To').fill('11:00');
  await availability.getByRole('button', { name: 'Add availability' }).click();
  await expect(page.getByRole('region', { name: 'Availability' }).getByRole('alert')).toContainText('The end time must be after the start time.');
  api.assertContract();
});

test('a block after the deadline needs an explicit acknowledgment', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Submit form', { due_at: at(14, '09:30') })], windows: [[14, '09:00', '12:00']] });
  await expect(page.getByText('due Mon 14 Dec 09:30')).toBeVisible();
  await page.getByRole('button', { name: 'Schedule Submit form' }).click();
  const form = page.getByRole('form', { name: 'Schedule Submit form' });
  await form.getByLabel('Start time').fill('10:00');
  await expect(form.getByText('This block ends after the deadline (Mon 14 Dec 09:30).')).toBeVisible();
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(form.getByRole('alert')).toContainText('Tick the box to schedule it anyway.');
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toHaveCount(0);

  await form.getByLabel(/Schedule it anyway/).check();
  await form.getByRole('button', { name: 'Add block' }).click();
  const block = day(page, 'Mon 14 Dec').locator('.planner-block');
  await expect(block).toContainText('After deadline');
  api.assertContract();
});

test('a change made elsewhere refreshes the planner instead of overwriting it', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Shared work')], windows: [[14, '09:00', '12:00']], blocks: [[14, id(1), '09:00', '09:30']] });
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toBeVisible();
  api.touchBlocks();
  await page.getByRole('button', { name: 'Move Shared work' }).click();
  const move = page.getByRole('form', { name: 'Move Shared work' });
  await move.getByLabel('Start time').fill('10:00');
  await move.getByRole('button', { name: 'Move block' }).click();
  await expect(move.getByRole('alert')).toContainText('This changed in another tab or on another device.');
  await expect([...api.blocks.values()][0]!.start_at).toBe(at(14, '09:00'));
  await move.getByRole('button', { name: 'Move block' }).click(); // the form now carries the refreshed versions
  await expect(day(page, 'Mon 14 Dec').locator('.planner-block')).toContainText('Mon 14 Dec 10:00–10:30');
  api.assertContract();
});

test('missing duration is a plain fix on the task, not an upsell, and other weeks stay visible', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Fuzzy idea', { duration_minutes: null }), task(2, 'Later work')], windows: [[14, '09:00', '12:00']],
    blocks: [[21, id(2), '09:00', '09:30']] });
  const fuzzy = page.locator('.planner-task').filter({ hasText: 'Fuzzy idea' });
  await expect(fuzzy).toContainText('No duration yet');
  await expect(fuzzy.getByRole('link', { name: 'Set a duration for Fuzzy idea' })).toHaveAttribute('href', `/tasks/${id(1)}`);
  await expect(fuzzy.getByRole('button', { name: /Schedule/ })).toHaveCount(0);
  await expect(page.locator('.planner-page').getByText(/upgrade|paid|\bAI\b/i)).toHaveCount(0);

  const elsewhere = page.getByRole('region', { name: /Scheduled in other weeks/ });
  await expect(elsewhere).toContainText('Later work');
  await expect(elsewhere).toContainText('Mon 21 Dec 09:00–09:30');
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByRole('heading', { name: 'Week of Mon 21 Dec – Sun 27 Dec' })).toBeVisible();
  await expect(day(page, 'Mon 21 Dec').locator('.planner-block')).toContainText('Later work');
  await expect(page.getByRole('region', { name: /Scheduled in other weeks/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'This week' }).click();
  await expect(page.getByRole('heading', { name: 'Week of Mon 14 Dec – Sun 20 Dec' })).toBeVisible();
  api.assertContract();
});

test('slow availability keeps the page loading instead of claiming there is none', async ({ page }) => {
  // Remember if the empty-availability text is ever drawn, even for one frame.
  await page.addInitScript(() => {
    const seen = () => { if (document.body?.innerText.includes('No availability this week.')) (window as unknown as { sawEmpty: boolean }).sawEmpty = true; };
    new MutationObserver(seen).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const api = await setUp(page, { tasks: [task(1, 'Read chapter')], windows: [[15, '14:00', '16:00']], availabilityDelayMs: 1500 });
  await expect(day(page, 'Tue 15 Dec')).toContainText('Available 14:00–16:00');
  await page.getByRole('button', { name: 'Schedule Read chapter' }).click();
  const form = page.getByRole('form', { name: 'Schedule Read chapter' });
  await expect(form.getByLabel('Date')).toHaveValue('2026-12-15');
  await expect(form.getByLabel('Start time')).toHaveValue('14:00');
  expect(await page.evaluate(() => (window as unknown as { sawEmpty?: boolean }).sawEmpty ?? false)).toBe(false);
  api.assertContract();
});

test('the agenda stays usable at mobile, tablet and desktop widths', async ({ page }) => {
  const api = await setUp(page, { tasks: [task(1, 'Morning review'), task(2, 'Unplaced task')], windows: [[14, '09:00', '12:00'], [16, '09:00', '12:00']], blocks: [[14, id(1), '09:00', '09:30']] });
  const screenshotDirectory = process.env.PLANNER_SCREENSHOT_DIR;
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const columns = await page.locator('.planner-days').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(width <= 1000 ? 1 : 7);
    await expect(page.getByRole('button', { name: 'Move Morning review' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Schedule Unplaced task' })).toBeVisible();
    if (screenshotDirectory) {
      await page.setViewportSize({ width, height: await page.evaluate(() => document.documentElement.scrollHeight + 80) });
      await page.screenshot({ path: path.join(screenshotDirectory, `dc-018-planner-${width}.png`), fullPage: true });
    }
  }
  // On a phone the whole flow still works: schedule the unplaced task from the list.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Schedule Unplaced task' }).click();
  const form = page.getByRole('form', { name: 'Schedule Unplaced task' });
  await form.getByLabel('Date').fill('2026-12-16');
  await form.getByLabel('Start time').fill('10:00');
  await form.getByRole('button', { name: 'Add block' }).click();
  await expect(day(page, 'Wed 16 Dec').locator('.planner-block')).toContainText('Unplaced task');
  api.assertContract();
});
