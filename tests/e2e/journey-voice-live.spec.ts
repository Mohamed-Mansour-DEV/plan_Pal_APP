// DC-027 voice journey on the real stack (see live-stack.ts): speech -> editable text -> saved task -> the
// same task can be prioritised and scheduled. The microphone is Chromium's fake device and the transcription
// provider is a local stand-in, so this is AUTOMATED SPEECH-STUB evidence only. Real, live-provider voice
// evidence is recorded separately in docs/evidence/dc027/live-voice-evidence.md and is never claimed here.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { interpretation } from '../fixtures/commands/intent-fixtures';
import { instant, nextWeek, requireDatabase, startLiveStack, type LiveStack } from './live-stack';

requireDatabase();
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
const week = nextWeek();
const SPOKEN = 'Buy oat milk tomorrow';
let stack: LiveStack;
let provider: Server;
let transcriptions = 0;

test.beforeAll(async () => {
  provider = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      if (request.url === '/v1/audio/transcriptions') transcriptions++;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(request.url === '/v1/audio/transcriptions' ? { text: SPOKEN } : { object: 'response', status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(interpretation({ intent: 'create_task', changes: { title: 'Buy oat milk at five' } })) }] }] }));
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  stack = await startLiveStack('dc027v', { env: (owner) => ({
    COMMANDS_ENABLED: 'true', COMMANDS_ALLOWED_OWNERS: owner, TRANSCRIPTION_ENABLED: 'true', TRANSCRIPTION_ALLOWED_OWNERS: owner, OPENAI_MODEL_ID: 'fixture',
    OPENAI_API_KEY: 'dc027-test-only-not-a-real-key', OPENAI_TRANSCRIPTION_MODEL_ID: 'gpt-transcribe',
    OPENAI_BASE_URL: 'http://127.0.0.1:' + (provider.address() as AddressInfo).port + '/v1',
  }) });
});
test.afterAll(async () => {
  await stack?.stop();
  await new Promise((resolve) => provider.close(resolve));
});

test('stubbed speech becomes a saved task that is then prioritised and scheduled; the stand-in is named in the test', async ({ page }) => {
  await stack.open(page, { 'POST commands/interpret': 'interpretCommand', 'PATCH commands/{id}': 'patchCommand', 'POST commands/{id}/confirm': 'confirmCommand' });
  await page.goto('/voice');
  await expect(page.getByRole('heading', { name: 'Type or speak a command', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Start recording', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Stop and transcribe', exact: true }).click();
  const box = page.getByLabel('Transcript (you can edit it)');
  await expect(box).toHaveValue(SPOKEN);
  await box.fill('Add Buy oat milk at five');
  await page.getByRole('button', { name: 'Preview command', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Buy oat milk at five');
  expect(await stack.query('SELECT id FROM tasks')).toEqual([]); // nothing is saved before confirm
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText('Task saved · Buy oat milk at five')).toBeVisible();
  expect(transcriptions).toBe(1);

  // The spoken task is an ordinary task: it can be prioritised and scheduled, and is listed after a reload.
  const rows = await stack.query<{ id: string; version: number }>("SELECT id, version FROM tasks WHERE title = 'Buy oat milk at five'");
  expect(rows).toHaveLength(1);
  const task = rows[0]!;
  // A spoken task has no duration yet; a block needs one that matches it (the same plain fix as in the manual flow).
  const sized = await stack.call<{ version: number }>('PATCH', `/tasks/${task.id}`, { expected_version: Number(task.version), duration_minutes: 30 });
  await stack.call('PATCH', `/tasks/${task.id}/priority`, { expected_version: Number(sized.version), quadrant: 'Q1' });
  await stack.call('POST', '/availability', { start_at: instant(week.iso, '09:00'), end_at: instant(week.iso, '12:00') });
  const [versions] = await stack.query<{ task_version: string | number; schedule_version: string | number }>('SELECT (SELECT version FROM tasks WHERE id = $1) AS task_version, (SELECT schedule_version FROM user_profiles LIMIT 1) AS schedule_version', [task.id]);
  await stack.call('POST', '/schedule', { task_id: task.id, start_at: instant(week.iso, '09:30'), end_at: instant(week.iso, '10:00'), expected_task_version: Number(versions!.task_version), expected_schedule_version: Number(versions!.schedule_version) });
  await page.goto('/tasks');
  await expect(page.locator('.task-row').filter({ hasText: 'Buy oat milk at five' })).toBeVisible();
  expect(await stack.query('SELECT start_at FROM schedule_blocks')).toEqual([{ start_at: new Date(instant(week.iso, '09:30')) }]);
  stack.assertVerified();
  stack.assertContract();
});
