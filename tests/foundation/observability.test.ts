// DC-047: logs carry no private content, IDs connect requests, alarms match what is emitted.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { runSynthetic } from '../../apps/api/src/jobs/synthetic.js';
import { configureLogging, describeError, logError, logEvent } from '../../apps/api/src/observability/log.js';
import { observedFetch } from '../../apps/api/src/observability/provider.js';
import { runWithTrace } from '../../apps/api/src/observability/trace.js';
import { firing, isFiring, metricsFrom, rules } from '../../scripts/ops/alarms.mjs';

const lines: string[] = [];
const capture = () => { lines.length = 0; configureLogging({ service: 'test', sink: (line) => lines.push(line), environment: 'test' }); };
const parsed = () => lines.map((line) => JSON.parse(line));
afterEach(() => configureLogging({ service: 'test', sink: null }));

describe('redaction', () => {
  it('replaces anything that is not an identifier, code or number', () => {
    capture();
    logEvent('x', { title: 'Call the doctor about results', email: 'a@b.com', token: 'eyJhbGciOiJIUzI1NiJ9.e30.sig', key: 'sk-abc123', status: 429, route: '/api/v1/tasks/:id' });
    expect(parsed()[0]).toMatchObject({ title: '[redacted]', email: '[redacted]', token: '[redacted]', key: '[redacted]', status: 429, route: '/api/v1/tasks/:id' });
  });
  it('reports where an error happened, never what it said', () => {
    capture();
    const error = Object.assign(new Error('duplicate key: Call the doctor\n    at secret.ts:1:1\npostgresql://user:pw@host/db'), { code: '23505' });
    logError('request_error', error);
    const text = lines.join('\n');
    expect(text).not.toMatch(/doctor|postgresql|pw@|secret\.ts/);
    expect(parsed()[0]).toMatchObject({ error_name: 'Error', error_code: '23505' });
    expect(describeError(error).error_at[0]).toMatch(/observability\.test\.ts:\d+$/);
  });
  it('reports a crash without its message and exits', () => {
    const script = `import { configureLogging, installCrashReporter } from './apps/api/src/observability/log.ts';
      configureLogging({ service: 'api' }); installCrashReporter(); setTimeout(() => { throw new Error('private task text'); }, 1);`;
    const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('"Crashes":1');
    expect(run.stdout + run.stderr).not.toContain('private task text');
  });
});

describe('request tracing', () => {
  it('keeps a client UUID, replaces anything else, and logs the route pattern only', async () => {
    capture();
    const app = createApp();
    const mine = '4e3bd0e4-1f86-4b7e-9d43-0d1d2f5a9c11';
    const refused = await app.inject({ method: 'GET', url: '/api/v1/tasks/private?q=secret', headers: { 'x-request-id': mine } });
    expect(refused.headers['x-request-id']).toBe(mine);
    expect(refused.json().error.requestId).toBe(mine);
    const other = await app.inject({ method: 'GET', url: '/nowhere', headers: { 'x-request-id': 'not an id; drop table' } });
    expect(other.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(parsed()[0]).toMatchObject({ event: 'request', trace_id: mine, status: 401, Requests: 1 });
    expect(lines.join()).not.toMatch(/secret|private|drop table/);
    await app.close();
  });
});

describe('provider calls', () => {
  it('counts 429 and unreachable providers', async () => {
    capture();
    await runWithTrace('t-1', () => observedFetch('commands', async () => new Response('', { status: 429 }))('http://x'));
    await expect(observedFetch('commands', async () => { throw new Error('down'); })('http://x')).rejects.toThrow('down');
    expect(parsed()[0]).toMatchObject({ trace_id: 't-1', Provider429: 1, ProviderErrors: 0 });
    expect(parsed()[1]).toMatchObject({ Provider429: 0, ProviderErrors: 1 });
  });
});

describe('synthetic journey', () => {
  const answers = (ready: number) => (async (url: URL) => new Response('', {
    status: url.pathname === '/health/live' ? 200 : url.pathname === '/health/ready' ? ready : 401 })) as unknown as typeof fetch;
  it('passes when healthy and fails when the database is not ready', async () => {
    capture();
    expect(await runSynthetic('http://x', answers(200))).toBe(true);
    expect(await runSynthetic('http://x', answers(503))).toBe(false);
    expect(lines.flatMap(metricsFrom).filter((p) => p.metric === 'SyntheticFailure').map((p) => p.value)).toEqual([0, 1]);
  });
});

describe('alarm rules', () => {
  const source = (dir: string): string => readdirSync(dir).map((name) => statSync(`${dir}/${name}`).isDirectory()
    ? source(`${dir}/${name}`) : readFileSync(`${dir}/${name}`, 'utf8')).join('\n');
  it('only watch metrics that the code emits', () => {
    const code = source('apps/api/src');
    for (const rule of rules.filter((r) => r.scope === 'app')) expect(code, rule.name).toContain(`'${rule.metric}'`);
  });
  it('fire on a breach and on silence, and not otherwise', () => {
    const now = 1_000_000_000;
    const rule = (name: string) => rules.find((r) => r.name === name)!;
    const point = (metric: string, value: number, ago: number) => ({ metric, value, at: now - ago * 1000 });
    expect(isFiring(rule('provider-429'), [1, 2, 3, 4].map((s) => point('Provider429', 1, s)), now)).toBe(false);
    expect(isFiring(rule('provider-429'), [1, 2, 3, 4, 5].map((s) => point('Provider429', 1, s)), now)).toBe(true);
    expect(isFiring(rule('worker-silent'), [point('WorkerHeartbeat', 1, 30)], now)).toBe(false);
    expect(isFiring(rule('worker-silent'), [point('WorkerHeartbeat', 1, 200)], now)).toBe(true);
    expect(firing([], now)).toEqual(['synthetic-missing', 'worker-silent']);
  });
});
