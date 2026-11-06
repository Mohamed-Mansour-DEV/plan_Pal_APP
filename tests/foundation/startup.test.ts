import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const entry = fileURLToPath(new URL('../../apps/api/dist/server.js', import.meta.url));

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port assigned.');
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

it('starts the built API and serves liveness while an unavailable database keeps readiness false', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [entry], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_PORT: String(port),
      DATABASE_URL: 'postgresql://planpal:local-only@127.0.0.1:1/planpal',
    },
  });
  const exited = once(child, 'exit');
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  try {
    const deadline = Date.now() + 8000;
    while (!output.includes('Plan Pal API started.') && Date.now() < deadline && child.exitCode === null) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    expect(output).toContain('Plan Pal API started.');
    const response = await fetch(`http://127.0.0.1:${port}/health/live`, { signal: AbortSignal.timeout(2000), headers: { connection: 'close' } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    const readiness = await fetch(`http://127.0.0.1:${port}/health/ready`, { signal: AbortSignal.timeout(2000), headers: { connection: 'close' } });
    expect(readiness.status).toBe(503);
    await readiness.arrayBuffer();
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
});

it('the built process fails on missing environment configuration without printing secrets', async () => {
  const env: NodeJS.ProcessEnv = { ...process.env, OPENAI_API_KEY: 'synthetic-secret-must-not-leak' };
  for (const name of ['NODE_ENV', 'API_HOST', 'API_PORT', 'DATABASE_URL']) delete env[name];
  const child = spawn(process.execPath, [entry], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  const [code] = await exited;
  expect(code).toBe(1);
  expect(output).toContain('Invalid environment configuration: NODE_ENV, API_HOST, API_PORT, DATABASE_URL.');
  expect(output).not.toContain('synthetic-secret-must-not-leak');
});
