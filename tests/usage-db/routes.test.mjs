// DC-048 through the real HTTP routes (command preview and voice): over a limit the provider is never called,
// metering holds no content, and nothing an AI call returned is shared between owners.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { createReplicas, consentGranted, identity, limits, multipartAudio, shared, wav } from './helpers.mjs';
import { UsageGovernor } from '../../apps/api/src/modules/usage/governor.ts';

let env;
beforeAll(async () => { env = await createReplicas(); }, 180000);
afterAll(async () => { await env?.drop(); });
beforeEach(async () => { await env.reset(); await env.sql('DELETE FROM command_drafts'); });

const [A, B] = [randomUUID(), randomUUID()];
const SECRET_TEXT = 'Call Dr Quentin Marchetti about the confidential contract';

function commandApp(database, usage, provider) {
  return createApp({ database: shared(database), identity, consent: consentGranted,
    commands: { provider, model: 'test-model', allowedOwners: new Set([A, B]), usage, perMinute: 1000, perDay: 10_000 } });
}
const interpreter = (usage = { inputTokens: 120, outputTokens: 30 }) => {
  const seen = [];
  return { seen, async interpret(request) { seen.push(request.input); return { kind: 'output', text: 'not json', usage }; } };
};
const post = (app, owner, payload) => app.inject({ method: 'POST', url: '/api/v1/commands/interpret', headers: { authorization: 'Bearer ' + owner }, payload });

describe('command preview', () => {
  it('stops over-limit requests with 429 QUOTA_EXHAUSTED before the provider, whichever replica receives them', async () => {
    const provider = interpreter();
    const apps = env.replicas.map((database) => commandApp(database, new UsageGovernor(database, limits({ owner: { aiJobsPerDay: 4 } })), provider));
    const responses = [];
    // One at a time: each replica also keeps its own one-request-per-owner guard, which is not what is tested here.
    for (let i = 0; i < 24; i++) responses.push(await post(apps[i % 2], A, { text: 'Add buy milk tomorrow' }));
    const codes = responses.map(r => r.statusCode);
    expect(codes.filter(c => c === 200)).toHaveLength(4);
    expect(codes.filter(c => c === 429)).toHaveLength(20);
    const refused = responses.find(r => r.statusCode === 429);
    expect(refused.json().error.code).toBe('QUOTA_EXHAUSTED');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(provider.seen).toHaveLength(4); // the provider saw exactly the admitted requests
    await Promise.all(apps.map(app => app.close()));
  });

  it('settles the reservation once when the provider call throws (estimate recorded) and once with reported counts on success', async () => {
    const usage = new UsageGovernor(env.replicas[0], limits());
    const throwing = { async interpret() { throw new Error('provider down'); } };
    const failed = await post(commandApp(env.replicas[0], usage, throwing), A, { text: 'Add buy milk' });
    expect(failed.statusCode).not.toBe(200);
    const rows = await env.sql("SELECT unit, basis, count(*)::int AS n FROM usage_events WHERE owner_id=$1 GROUP BY unit, basis ORDER BY unit", [A]);
    expect(rows).toEqual([{ unit: 'ai_job', basis: 'reported', n: 1 }, { unit: 'input_token', basis: 'estimated', n: 1 }, { unit: 'output_token', basis: 'estimated', n: 1 }]);
    expect(await env.sql("SELECT used::int AS used FROM usage_quota_owner WHERE owner_id=$1 AND unit='ai_job'", [A])).toEqual([{ used: 1 }]);
    await env.reset();
    expect((await post(commandApp(env.replicas[0], usage, interpreter()), A, { text: 'Add buy milk' })).statusCode).toBe(200);
    expect(await env.sql("SELECT unit, basis, count(*)::int AS n FROM usage_events WHERE owner_id=$1 GROUP BY unit, basis ORDER BY unit", [A]))
      .toEqual([{ unit: 'ai_job', basis: 'reported', n: 1 }, { unit: 'input_token', basis: 'reported', n: 1 }, { unit: 'output_token', basis: 'reported', n: 1 }]);
  });

  it('answers 503 PROVIDER_UNAVAILABLE without a provider call while protection is on', async () => {
    const provider = interpreter();
    const usage = new UsageGovernor(env.replicas[0], limits({ spike: { callsPerWindow: 1, windowSeconds: 3600 } }));
    const app = commandApp(env.replicas[0], usage, provider);
    expect((await post(app, A, { text: 'Add buy milk' })).statusCode).toBe(200);
    const blocked = await post(app, B, { text: 'Add buy bread' });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(await post(app, B, { text: 'Add buy bread' })).toMatchObject({ statusCode: 503 });
    expect(provider.seen).toEqual(['Add buy milk']);
    await app.close();
  });

  it('meters what was used by owner, unit, quantity and price version, and stores no text', async () => {
    const provider = interpreter();
    const app = commandApp(env.replicas[0], new UsageGovernor(env.replicas[0], limits()), provider);
    expect((await post(app, A, { text: SECRET_TEXT })).statusCode).toBe(200);
    const rows = await env.sql('SELECT * FROM usage_events WHERE owner_id=$1 ORDER BY unit', [A]);
    expect(rows.map(r => [r.unit, Number(r.quantity), r.basis, r.price_version])).toEqual([
      ['ai_job', 1, 'reported', 'assumed-2026-12-01'], ['input_token', 120, 'reported', 'assumed-2026-12-01'], ['output_token', 30, 'reported', 'assumed-2026-12-01']]);
    const everything = JSON.stringify(await env.sql('SELECT * FROM usage_events')) + JSON.stringify(await env.sql('SELECT * FROM usage_quota_owner')) + JSON.stringify(await env.sql('SELECT * FROM usage_quota_global'));
    for (const word of ['Quentin', 'Marchetti', 'confidential', 'contract']) expect(everything).not.toContain(word);
    await app.close();
  });

  it('never shares an AI result between owners: identical text from two owners is two provider calls and two private drafts', async () => {
    const provider = interpreter();
    const app = commandApp(env.replicas[0], new UsageGovernor(env.replicas[0], limits()), provider);
    const first = await post(app, A, { text: SECRET_TEXT });
    const second = await post(app, B, { text: SECRET_TEXT });
    const again = await post(app, A, { text: SECRET_TEXT });
    expect([first.statusCode, second.statusCode, again.statusCode]).toEqual([200, 200, 200]);
    expect(provider.seen).toHaveLength(3); // no reuse, not even for the same owner
    const drafts = await env.sql('SELECT id, owner_id FROM command_drafts');
    expect(new Set(drafts.map(d => d.id)).size).toBe(3);
    expect(drafts.filter(d => d.owner_id === A)).toHaveLength(2);
    expect(drafts.filter(d => d.owner_id === B)).toHaveLength(1);
    await app.close();
  });
});

describe('voice', () => {
  const transcriber = () => {
    const seen = [];
    return { seen, async transcribe(request) { seen.push(request.audio.length); return { kind: 'text', text: 'hello' }; } };
  };
  const voiceApp = (database, usage, provider) => createApp({ database: shared(database), identity, consent: consentGranted,
    transcription: { provider, model: 'whisper-test', allowedOwners: new Set([A, B]), usage, limits: { perMinute: 100, perDay: 1000 } } });
  const upload = async (app, owner, seconds) => {
    const { payload, headers } = await multipartAudio(wav(seconds));
    return app.inject({ method: 'POST', url: '/api/v1/transcriptions', headers: { ...headers, authorization: 'Bearer ' + owner }, payload });
  };

  it('meters audio seconds measured from the recording and refuses past the daily audio quota without calling the provider', async () => {
    const provider = transcriber();
    const app = voiceApp(env.replicas[0], new UsageGovernor(env.replicas[0], limits({ owner: { audioSecondsPerDay: 5 } })), provider);
    expect((await upload(app, A, 2)).statusCode).toBe(200);
    expect((await upload(app, A, 2)).statusCode).toBe(200);
    const refused = await upload(app, A, 2); // 4 s used, 2 s more would pass 5 s
    expect(refused.statusCode).toBe(429);
    expect(refused.json().error.code).toBe('QUOTA_EXHAUSTED');
    expect(provider.seen).toHaveLength(2);
    const rows = await env.sql("SELECT unit, sum(quantity)::int AS quantity, min(basis) AS basis, min(cost_micros)::int AS cost FROM usage_events WHERE owner_id=$1 GROUP BY unit ORDER BY unit", [A]);
    expect(rows).toEqual([{ unit: 'ai_job', quantity: 2, basis: 'reported', cost: 0 }, { unit: 'audio_second', quantity: 4, basis: 'reported', cost: 200 }]);
    expect((await upload(app, B, 2)).statusCode).toBe(200); // another owner is not affected
    await app.close();
  });

  it('settles the reservation once when the provider call throws: audio seconds stay visible', async () => {
    const throwing = { async transcribe() { throw new Error('provider down'); } };
    const app = voiceApp(env.replicas[0], new UsageGovernor(env.replicas[0], limits()), throwing);
    expect((await upload(app, A, 2)).statusCode).not.toBe(200);
    const rows = await env.sql("SELECT unit, quantity::int AS quantity FROM usage_events WHERE owner_id=$1 ORDER BY unit", [A]);
    expect(rows).toEqual([{ unit: 'ai_job', quantity: 1 }, { unit: 'audio_second', quantity: 2 }]);
    expect(await env.sql("SELECT unit, used::int AS used FROM usage_quota_owner WHERE owner_id=$1 ORDER BY unit", [A])).toEqual([{ unit: 'ai_job', used: 1 }, { unit: 'audio_second', used: 2 }]);
    await app.close();
  });
});

describe('no cross-user result caching (guard)', () => {
  const walk = dir => readdirSync(dir).flatMap(name => {
    const full = `${dir}/${name}`;
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  it('keeps every AI path free of result caches and memoization', () => {
    const files = ['commands', 'transcription', 'classification', 'jobs', 'usage'].flatMap(dir => walk(`apps/api/src/modules/${dir}`)).filter(f => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter(file => /\b(cache|cached|caching|memoi[sz]e|memo|lru)\b|new WeakMap|response\s*cache/i.test(readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
    expect(offenders, 'An AI path must not keep results between requests. Remove the cache or review this guard.').toEqual([]);
  });
});
