// DC-032 on the real stack (see live-stack.ts): the help page is followed literally, so wrong help fails here.
// The AI provider is a stand-in that returns the words a model should copy from each help example; the
// server rules, the review, the confirmation and the saved rows are real. It is not evidence about the model.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { COMMAND_EXAMPLES, HELP_TOPICS } from '../../apps/web/src/features/help/content';
import { addDays, localDate } from '../../apps/web/src/features/planner/time';
import { HELP_INTERPRETATIONS } from '../fixtures/commands/help-examples';
import { instant, nextWeek, requireDatabase, startLiveStack, TIMEZONE, type LiveStack } from './live-stack';

requireDatabase();
const week = nextWeek();
let stack: LiveStack;
let provider: Server;
let model = HELP_INTERPRETATIONS['Plan my next week'];

test.beforeEach(async ({ page }) => {
  provider = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ object: 'response', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(model) }] }] }));
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  stack = await startLiveStack('dc032', { env: (owner) => ({
    COMMANDS_ENABLED: 'true', COMMANDS_ALLOWED_OWNERS: owner, OPENAI_MODEL_ID: 'fixture', OPENAI_API_KEY: 'local-fixture',
    OPENAI_BASE_URL: 'http://127.0.0.1:' + (provider.address() as AddressInfo).port + '/v1',
  }) });
  await grantAiConsent(stack);
  await stack.open(page, { 'POST tasks': 'createTask', 'POST plans': 'createPlan', 'POST plans/{id}/apply': 'applyPlan',
    'POST commands/interpret': 'interpretCommand', 'POST commands/{id}/confirm': 'confirmCommand' });
});
/** DC-041: voice and commands start only after the owner agrees to AI processing; agree through the real endpoint. */
async function grantAiConsent(live: LiveStack) {
  const consent = await live.call<{ version: number }>('GET', '/consents');
  await live.call('PATCH', '/consents', { expected_version: consent.version, ai_sharing: true, document_version: 'ai-sharing-2026-12-v1' });
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
  stack.assertContract();
  await stack.stop();
  await new Promise((resolve) => provider.close(resolve));
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const guide = (page: Page, id: string) => page.locator(`details#${id}`);
/** Opens a guide in Help and follows its link, as a reader would. */
async function follow(page: Page, id: string) {
  await page.goto('/help#' + id);
  await guide(page, id).getByRole('link').click();
}
async function shots(page: Page, name: string) {
  const dir = process.env.HELP_SCREENSHOT_DIR;
  if (!dir) return;
  const original = page.viewportSize()!;
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    await page.screenshot({ path: path.join(dir, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize(original);
}

test('the free guides work as written: add, prioritise, set availability, schedule, plan and apply', async ({ page }) => {
  test.slow();
  // Today with no tasks leads a new user to the first guide.
  await page.goto('/today');
  await page.getByRole('link', { name: 'See how planning works' }).click();
  await expect(guide(page, 'getting-started').getByRole('listitem')).toHaveCount(5);
  await expect(guide(page, 'getting-started').locator('summary')).toBeFocused();
  await shots(page, 'help');

  await test.step('Getting started and Times look wrong: the profile has the time zone and the gap', async () => {
    await follow(page, 'time-zone');
    await expect(page.getByLabel('Time zone')).toHaveValue(TIMEZONE);
    await expect(page.getByLabel('Gap between tasks in minutes')).toBeVisible();
    await page.getByLabel('Time zone').fill('Europe/Istanbul');
    await button(page, 'Save planning profile').click();
  });

  await test.step('Add and edit a task', async () => {
    await follow(page, 'add-a-task');
    for (const title of ['Prepare slides', 'Read chapter']) {
      await page.getByRole('banner').getByRole('button', { name: 'Add task' }).click();
      const drawer = page.getByRole('dialog');
      await drawer.getByLabel('Title').fill(title);
      if (title === 'Prepare slides') await drawer.getByLabel('Duration (minutes)').fill('30');
      await drawer.getByRole('button', { name: 'Add task', exact: true }).click();
      await expect(page.locator('.task-row').filter({ hasText: title })).toBeVisible();
    }
    await page.getByRole('checkbox', { name: 'Complete Read chapter' }).click();
    await button(page, 'Undo').click();
    await expect(page.getByRole('checkbox', { name: 'Complete Read chapter' })).not.toBeChecked();
  });

  await test.step('Priorities and the matrix', async () => {
    await follow(page, 'priorities');
    await expect(page.getByRole('region', { name: /Needs clarification/ }).getByText('Prepare slides')).toBeVisible();
    for (const title of ['Prepare slides', 'Read chapter']) {
      await page.getByLabel(`Move ${title} to a quadrant`).selectOption('Q1');
      await expect(page.getByRole('region', { name: /Q1 Do first/ }).getByText(title, { exact: true })).toBeVisible();
    }
  });

  const openWeek = async () => {
    await button(page, 'Next week').click();
    await expect(page.getByRole('heading', { name: new RegExp(`^Week of ${week.label}`) })).toBeVisible();
  };
  await test.step('Schedule a task yourself: availability, add a block, move it, unschedule it', async () => {
    await follow(page, 'schedule');
    await openWeek();
    const form = page.getByRole('form', { name: 'Add availability' });
    await form.getByLabel('Date').fill(week.iso);
    await form.getByLabel('From').fill('09:00');
    await form.getByLabel('To', { exact: true }).fill('12:00');
    await button(page, 'Add availability').click();
    await expect(page.getByText('Available 09:00–12:00')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Set a duration for Read chapter' })).toHaveText('Set duration');
    await button(page, 'Schedule Prepare slides').click();
    await button(page, 'Add block').click();
    await expect(page.getByText('Block scheduled.')).toBeVisible();
    await button(page, 'Move Prepare slides').click();
    await page.getByRole('form', { name: 'Move Prepare slides' }).getByLabel('Start time').fill('10:00');
    await button(page, 'Move block').click();
    await expect(page.getByText('Block moved.')).toBeVisible();
    await expect(page.locator('.planner-block').filter({ hasText: '10:00–10:30' })).toBeVisible();
    await button(page, 'Unschedule Prepare slides').click();
    await expect(button(page, 'Schedule Prepare slides')).toBeVisible();
    expect(await stack.query('SELECT id FROM schedule_blocks')).toEqual([]);
  });

  await test.step('Let the app suggest a plan, and why a task was not placed', async () => {
    await page.getByRole('link', { name: 'Build schedule' }).click();
    await page.getByRole('radio', { name: 'Next week', exact: true }).check();
    await button(page, 'Generate plan').click();
    await expect(page.getByText('Q1 Do first: earliest available 30-minute slot.')).toBeVisible();
    const notPlaced = page.getByRole('region', { name: /Not placed/ });
    await expect(notPlaced).toContainText('Read chapter');
    await expect(notPlaced).toContainText('No duration yet');
    expect(await stack.query('SELECT id FROM schedule_blocks')).toEqual([]);
    await button(page, 'Apply 1 selected').click();
    await expect(page.getByRole('heading', { name: 'Plan applied' })).toBeVisible();
    expect(await stack.query('SELECT source FROM schedule_blocks')).toEqual([{ source: 'auto' }]);
  });
});

test('every command example in help works: preview, confirm and the saved result', async ({ page }) => {
  test.slow();
  const tomorrow = addDays(localDate(Date.now(), TIMEZONE), 1);
  await stack.call('POST', '/availability', { start_at: instant(tomorrow, '09:00'), end_at: instant(tomorrow, '18:00') });
  const slides = async () => (await stack.query<{ status: string; duration_minutes: number; start_at: Date | null }>(
    "SELECT t.status, t.duration_minutes, b.start_at FROM tasks t LEFT JOIN schedule_blocks b ON b.task_id = t.id WHERE t.title = 'Prepare slides'"))[0];
  const at = (hhmm: string) => new Date(instant(tomorrow, hhmm));
  const saved: Record<(typeof COMMAND_EXAMPLES)[number]['say'], () => Promise<void>> = {
    'Add a task to write the report tomorrow': async () => {
      expect(await stack.query("SELECT due_at FROM tasks WHERE title = 'write the report'")).toEqual([{ due_at: new Date(Date.parse(instant(tomorrow, '23:59')) + 59_000) }]);
    },
    'Add Prepare slides for 90 minutes, due in 3 days': async () => {
      expect(await stack.query("SELECT duration_minutes, due_at FROM tasks WHERE title = 'Prepare slides'"))
        .toEqual([{ duration_minutes: 90, due_at: new Date(Date.parse(instant(addDays(tomorrow, 2), '23:59')) + 59_000) }]);
    },
    'Change Prepare slides to 60 minutes': async () => { expect(await slides()).toMatchObject({ duration_minutes: 60, start_at: null }); },
    'Schedule Prepare slides tomorrow at 14:00': async () => { expect(await slides()).toMatchObject({ start_at: at('14:00') }); },
    'Move Prepare slides to tomorrow at 3pm': async () => { expect(await slides()).toMatchObject({ start_at: at('15:00') }); },
    'Unschedule Prepare slides': async () => { expect(await slides()).toMatchObject({ status: 'open', start_at: null }); },
    'Mark Prepare slides as done': async () => { expect(await slides()).toMatchObject({ status: 'completed' }); },
    'Reopen Prepare slides': async () => { expect(await slides()).toMatchObject({ status: 'open' }); },
    'Plan my next week': async () => {
      await page.getByRole('link', { name: 'Review plan' }).click();
      await expect(page.getByRole('heading', { name: 'Plan preview' })).toBeVisible();
      expect(await slides()).toMatchObject({ start_at: null }); // a plan command only prepares the preview
    },
  };
  await page.goto('/help#commands');
  for (const { say } of COMMAND_EXAMPLES) await expect(guide(page, 'commands')).toContainText(say);
  await guide(page, 'commands').getByRole('link', { name: 'Open commands' }).click();

  for (const { say } of COMMAND_EXAMPLES) {
    await test.step(say, async () => {
      model = HELP_INTERPRETATIONS[say];
      await page.goto('/voice');
      await page.getByRole('textbox', { name: 'Command', exact: true }).fill(say);
      await button(page, 'Preview command').click();
      await expect(button(page, 'Confirm')).toBeEnabled();
      await button(page, 'Confirm').click();
      await expect(button(page, 'New command')).toBeVisible();
      await saved[say]();
    });
  }
});

test('search, keyboard and links to one guide', async ({ page }) => {
  await page.goto('/help');
  await expect(guide(page, 'getting-started')).toHaveAttribute('open');
  await page.getByLabel('Search help').fill('time zone');
  await expect(guide(page, 'time-zone')).toBeVisible();
  await expect(guide(page, 'commands')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: /guides? found/ })).toBeVisible();
  await guide(page, 'time-zone').locator('summary').press('Enter');
  await expect(guide(page, 'time-zone')).toContainText('Europe/Istanbul');
  await page.getByLabel('Search help').fill('zzzz');
  await expect(page.getByText('0 guides found.')).toBeVisible();
  await page.getByLabel('Search help').fill('');
  await expect(page.locator('details.help-topic')).toHaveCount(HELP_TOPICS.length);
  // Every guide open at 390 px: nothing is wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const { id } of HELP_TOPICS) if (await guide(page, id).getAttribute('open') === null) await guide(page, id).locator('summary').click();
  await expect(page.locator('details.help-topic[open]')).toHaveCount(HELP_TOPICS.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shots(page, 'help-all-open');
  // No page exists behind these two, so they must not look usable.
  await expect(button(page, 'Contact support')).toBeDisabled();
  await expect(button(page, 'Send feedback')).toBeDisabled();
});
