import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const entry = fileURLToPath(new URL('../../apps/api/dist/server.js', import.meta.url));
// Each test starts a built Node process; under full-suite load that can exceed vitest's 15 s default.
const SPAWN_TIMEOUT_MS = 60_000;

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
}, SPAWN_TIMEOUT_MS);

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
}, SPAWN_TIMEOUT_MS);

// DC-056: the signed TEST store adapter must never run outside local or test environments (fail closed).
for (const [label, extra] of [
  ['staging', { PLANPAL_ENV: 'staging', NODE_ENV: 'test' }],
  ['production', { PLANPAL_ENV: 'production', NODE_ENV: 'production' }],
  ['an unset environment name', { NODE_ENV: 'test' }],
  ['NODE_ENV production even when PLANPAL_ENV is local', { PLANPAL_ENV: 'local', NODE_ENV: 'production' }],
] as const) {
  it(`refuses to start with entitlements on and the test store adapter in ${label}, without printing the secret`, async () => {
    const env: NodeJS.ProcessEnv = {
      ...process.env, API_HOST: '127.0.0.1', API_PORT: String(await freePort()), DATABASE_URL: 'postgresql://planpal:local-only@127.0.0.1:1/planpal',
      ENTITLEMENTS_ENABLED: 'true', STORE_TEST_ADAPTER_SECRET: 'synthetic-store-secret-must-not-leak',
    };
    delete env.PLANPAL_ENV;
    Object.assign(env, extra);
    const child = spawn(process.execPath, [entry], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(child, 'exit');
    let output = '';
    child.stdout.on('data', chunk => { output += String(chunk); });
    child.stderr.on('data', chunk => { output += String(chunk); });
    const [code] = await exited;
    expect(code).toBe(1);
    expect(output).toContain('Invalid environment configuration: STORE_TEST_ADAPTER_SECRET.');
    expect(output).not.toContain('Plan Pal API started.');
    expect(output).not.toContain('synthetic-store-secret-must-not-leak');
  }, SPAWN_TIMEOUT_MS);
}
