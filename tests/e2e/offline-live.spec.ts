// DC-039: losing the connection, against the built API and a real database.
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { requireDatabase, startLiveStack, type LiveStack } from './live-stack';

requireDatabase();
let stack: LiveStack;
test.beforeAll(async () => { stack = await startLiveStack('dc039'); });
test.afterAll(async () => { await stack?.stop(); });

/** What happens to /api/v1 requests: they work, never arrive, or arrive and their answer is lost. */
type Network = { mode: 'up' | 'down' | 'answer lost'; posts: { title: string; idempotency_key?: string }[] };
async function open(page: Page): Promise<Network> {
  await stack.open(page, { 'POST tasks': 'createTask', 'GET tasks': 'listTasks' });
  const network: Network = { mode: 'up', posts: [] };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.url().endsWith('/tasks') && network.mode !== 'down') {
      const body = request.postDataJSON() as Network['posts'][number];
      network.posts.push(body);
      if (network.mode === 'answer lost') {
        await stack.call('POST', '/tasks', body);
        network.mode = 'down';
      }
    }
    if (network.mode === 'down') return route.abort('internetdisconnected');
    return route.fallback();
  });
  await page.goto('/tasks');
  // Everything has loaded, so no late answer can contradict a test that goes offline.
  await expect(page.getByRole('heading', { name: /^Tasks \(\d+\)$/ })).toBeVisible();
  await page.waitForLoadState('networkidle');
  return network;
}
test.beforeEach(async () => { await stack.query('DELETE FROM tasks'); });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'wait' }); stack.assertContract(); });

const drawer = (page: Page) => page.getByRole('dialog');
const add = (page: Page) => drawer(page).getByRole('button', { name: 'Add task', exact: true });
const offline = (page: Page) => page.getByRole('status').filter({ hasText: 'You are offline.' });
const row = (page: Page, title: string) => page.locator('.task-row').filter({ hasText: title });
const titles = async () => (await stack.query<{ title: string }>('SELECT title FROM tasks ORDER BY created_at')).map((task) => task.title);
const checkAgain = (page: Page) => page.getByRole('button', { name: 'Check again' }).click();
async function type(page: Page, title: string) {
  await page.getByRole('button', { name: 'New task' }).click();
  await drawer(page).getByLabel('Title').fill(title);
}
async function goDown(page: Page, network: Network) {
  network.mode = 'down';
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(offline(page)).toBeVisible();
}
async function shots(page: Page, name: string) {
  const dir = process.env.OFFLINE_SCREENSHOT_DIR;
  if (!dir) return;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    if (await drawer(page).count()) await drawer(page).evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await page.screenshot({ path: path.join(dir, `${name}-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

test('offline: loaded tasks stay readable and marked as old, changes are off, and the return refreshes them', async ({ page }) => {
  await stack.call('POST', '/tasks', { title: 'Write report' });
  const network = await open(page);
  await expect(row(page, 'Write report')).toBeVisible();
  await goDown(page, network);
  await expect(offline(page)).toContainText(/loaded before \d{1,2}:\d{2}.* may be out of date/);
  await expect(page.getByText(/^Tasks loaded at .* They may be out of date\./)).toBeVisible();
  await expect(row(page, 'Write report')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Complete Write report' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await shots(page, 'offline-tasks');
  await stack.call('POST', '/tasks', { title: 'Added on the phone' });
  network.mode = 'up';
  await checkAgain(page);
  await expect(row(page, 'Added on the phone')).toBeVisible();
  await expect(offline(page)).toHaveCount(0);
  await expect(page.getByText(/^Tasks loaded at/)).toHaveCount(0);
});

test('a draft typed offline is never sent by the reconnection; the person reviews and adds it', async ({ page }) => {
  const network = await open(page);
  await goDown(page, network);
  await type(page, 'Buy milk');
  await expect(add(page)).toBeDisabled();
  await expect(drawer(page).getByText('This draft stays in this tab.', { exact: false })).toBeVisible();
  await shots(page, 'offline-draft');
  await page.keyboard.press('Escape');
  network.mode = 'up';
  await checkAgain(page);
  await expect(page.getByText('The task draft “Buy milk” has not been added.', { exact: false })).toBeVisible();
  await shots(page, 'reconnected-draft');
  expect(network.posts).toEqual([]);
  expect(await titles()).toEqual([]);
  await page.getByRole('button', { name: 'Review draft' }).click();
  await expect(drawer(page).getByLabel('Title')).toHaveValue('Buy milk');
  await add(page).click();
  await expect(row(page, 'Buy milk')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review draft' })).toHaveCount(0);
  expect(await titles()).toEqual(['Buy milk']);
});

test('a retry after a lost answer, also after a reload, adds the task once', async ({ page }) => {
  const network = await open(page);
  await type(page, 'Buy milk');
  network.mode = 'answer lost';
  await add(page).click();
  await expect(drawer(page).getByText('The server did not confirm that this task was added.', { exact: false })).toBeVisible();
  await shots(page, 'unconfirmed');
  expect(await titles()).toEqual(['Buy milk']);
  network.mode = 'up';
  await page.reload();
  await page.getByRole('button', { name: 'New task' }).click();
  await expect(drawer(page).getByLabel('Title')).toHaveValue('Buy milk');
  await add(page).click();
  await expect(drawer(page)).toHaveCount(0);
  await expect(row(page, 'Buy milk')).toHaveCount(1);
  expect(await titles()).toEqual(['Buy milk']);
  expect(network.posts).toHaveLength(2);
  expect(network.posts[1]!.idempotency_key).toBe(network.posts[0]!.idempotency_key);
});

test('a draft changed after it was already added asks first instead of adding a second task', async ({ page }) => {
  const network = await open(page);
  await type(page, 'Buy milk');
  network.mode = 'answer lost';
  await add(page).click();
  await expect(offline(page)).toBeVisible();
  network.mode = 'up';
  await expect(add(page)).toBeEnabled({ timeout: 15_000 });
  await drawer(page).getByLabel('Title').fill('Buy oat milk');
  await add(page).click();
  await expect(drawer(page).getByText('Check your tasks first')).toBeVisible();
  await shots(page, 'already-added');
  expect(await titles()).toEqual(['Buy milk']);
  await drawer(page).getByRole('button', { name: 'Keep it as a separate task' }).click();
  await add(page).click();
  await expect(drawer(page)).toHaveCount(0);
  expect(await titles()).toEqual(['Buy milk', 'Buy oat milk']);
});

test('a new task the server refuses says so and keeps the draft', async ({ page }) => {
  const network = await open(page);
  await type(page, 'Buy milk');
  const refuse = async (status: number, code: string) => {
    await page.route('**/api/v1/tasks', (route) => route.request().method() === 'POST'
      ? route.fulfill({ status, json: { error: { code, message: 'Refused.', requestId: 'req-1' } } }) : route.fallback(), { times: 1 });
    await add(page).click();
  };
  await refuse(404, 'NOT_FOUND');
  await expect(drawer(page).getByRole('alert')).toHaveText('The task was not added. Its list or goal may have been deleted. Choose another one and try again.');
  await refuse(429, 'RATE_LIMITED');
  await expect(drawer(page).getByRole('alert')).toHaveText('The task was not added. Wait a moment and try again.');
  await expect(drawer(page).getByLabel('Title')).toHaveValue('Buy milk');
  expect(network.posts).toEqual([]);
  await add(page).click();
  await expect(drawer(page)).toHaveCount(0);
  expect(await titles()).toEqual(['Buy milk']);
});

test('signing out while offline removes the draft and the loaded tasks', async ({ page }) => {
  await stack.call('POST', '/tasks', { title: 'Write report' });
  const network = await open(page);
  await expect(row(page, 'Write report')).toBeVisible();
  await goDown(page, network);
  await type(page, 'Private draft');
  await page.keyboard.press('Escape');
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('task-draft:')))).toEqual([]);
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Write report')).toHaveCount(0);
  await expect(page.getByText('Private draft')).toHaveCount(0);
});
