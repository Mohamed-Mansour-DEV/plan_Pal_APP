// DC-018 acceptance on the real stack: create, move and remove a block through the built API server
// and PostgreSQL (see live-stack.ts), with a reload and a database check after every step.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { TIMEZONE, instant, nextWeek, requireDatabase, startLiveStack, type LiveStack } from './live-stack';

requireDatabase();
let stack: LiveStack;
test.beforeAll(async () => {
  stack = await startLiveStack('dc018');
  await stack.call('POST', '/tasks', { title: 'Write report', duration_minutes: 30 });
});
test.afterAll(async () => { await stack?.stop(); });

const PLANNER_OPERATIONS = {
  'GET schedule': 'getSchedule', 'POST schedule': 'createBlock', 'PATCH schedule/{id}': 'patchBlock', 'DELETE schedule/{id}': 'deleteBlock',
  'GET availability': 'listAvailability', 'POST availability': 'createAvailability', 'DELETE availability/{id}': 'deleteAvailability',
};

test('real API and database: create, move and unschedule a block, and each change survives a reload', async ({ page }) => {
  const shots = process.env.PLANNER_SCREENSHOT_DIR;
  if (shots) await mkdir(shots, { recursive: true });
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `dc-018-live-${name}.png`), fullPage: true }); };
  const savedBlocks = () => stack.query(
    'SELECT b.start_at, b.end_at, b.source, b.locked FROM schedule_blocks b JOIN tasks t ON t.id = b.task_id WHERE t.title = $1', ['Write report']);
  const week = nextWeek();
  await stack.open(page, PLANNER_OPERATIONS);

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

  stack.assertVerified();
  stack.assertContract();
});
