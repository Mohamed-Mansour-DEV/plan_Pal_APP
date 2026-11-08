import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { reportBackgroundDatabaseError } from '../../apps/api/src/database.js';

afterEach(() => vi.restoreAllMocks());

const root = fileURLToPath(new URL('../../', import.meta.url));

it('loads the local .env file for the README database commands', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };

  expect(packageJson.scripts['db:migrate']).toContain('--env-file-if-exists=.env');
  expect(packageJson.scripts['db:seed']).toContain('--env-file-if-exists=.env');
  expect(packageJson.scripts['test:integration']).toContain('--env-file-if-exists=.env');
});

it('handles background database failures without leaking their details', () => {
  const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const sensitiveError = new Error('postgresql://user:private-password@example.test/database');

  expect(() => reportBackgroundDatabaseError(sensitiveError)).not.toThrow();
  expect(write).toHaveBeenCalledOnce();
  expect(String(write.mock.calls[0]?.[0])).not.toContain('private-password');
});

it.each(['migrate.mjs', 'seed.mjs'])('%s fails safely when DATABASE_URL is missing', async script => {
  const env: NodeJS.ProcessEnv = { ...process.env, OPENAI_API_KEY: 'synthetic-secret-must-not-leak' };
  delete env.DATABASE_URL;
  const entry = fileURLToPath(new URL(`../../scripts/db/${script}`, import.meta.url));
  const child = spawn(process.execPath, [entry], {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  const [code] = await once(child, 'exit');

  expect(code).toBe(1);
  expect(output).toContain('Missing or invalid environment configuration: DATABASE_URL.');
  expect(output).not.toContain('DatabaseConfigurationError');
  expect(output).not.toContain('synthetic-secret-must-not-leak');
});
