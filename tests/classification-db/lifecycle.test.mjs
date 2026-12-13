// DC-011: clarification, override and refresh lifecycle on real PostgreSQL.
// Same harness as tests/tasks-db: a scratch database migrated by the DC-001
// runner, real HTTP routes with a simulated identity. Provider calls (DC-010
// seeding only) use a scripted provider; DC-011 itself never calls one.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.ts';
import { PostgresDatabase } from '../../apps/api/src/database.ts';
import { classifyEvidence } from '../../apps/api/src/modules/classification/adapter.ts';
import { classifyTask } from '../../apps/api/src/modules/classification/policy-service.ts';
import { createClassificationPorts, HISTORY_LIMIT } from '../../apps/api/src/modules/domain/classifications.ts';
import { refreshDueClassifications } from '../../apps/api/src/modules/domain/classification-lifecycle.ts';
import { FakeProvider, testConfig } from '../integration/classification/fakeProvider.ts';

const a = randomUUID(), b = randomUUID(), sessionId = randomUUID();
const databaseName = 'planpal_dc011_' + randomUUID().replaceAll('-', '');
const GOAL = randomUUID();
const HOUR = 3_600_000;
let admin, db, app, created;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw new Error('A loopback database is required.');
  admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  url.pathname = '/' + databaseName;
  const migration = spawnSync(process.execPath, ['scripts/db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url.href }, windowsHide: true });
  expect(migration.status, String(migration.stderr)).toBe(0);
  db = new PostgresDatabase(url.href);
  app = createApp({ database: db, identity: { async verify(ownerId) {
    if (![a,b].includes(ownerId)) throw new Error('Unknown test identity.');
    return { ownerId, sessionId };
  } } });
  const profile = await request(a,'GET','/me',200);
  await request(a,'PATCH','/me',200,{ expected_version: profile.version, timezone: 'Europe/Istanbul',
    goals: [{ id: GOAL, title: 'Pass the calculus course', description: null, active: true }] });
  // Ten days of availability, so capacity is never the deciding factor by accident.
  await sql('INSERT INTO availability(owner_id,start_at,end_at) VALUES ($1,$2,$3)', [a, iso(-HOUR), iso(240 * HOUR)]);
});
afterAll(async () => {
  await app?.close();
  if (created) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  await admin?.end();
});

// --- helpers ---------------------------------------------------------------------------------
const iso = (offsetMs, from = Date.now()) => new Date(from + offsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
async function sql(text, params) { return db.transaction(client => client.query(text, params)); }
async function send(owner, method, path, payload) {
  return app.inject({ method, url: '/api/v1' + path, headers: { authorization: 'Bearer ' + owner }, payload });
}
async function request(owner, method, path, status, payload) {
  const response = await send(owner, method, path, payload);
  expect(response.statusCode, method + ' ' + path + ' ' + response.body).toBe(status);
  return response.body ? response.json() : undefined;
}
const unknown = { value: 'unknown', quotes: [], reason: '' };
const model = (patch = {}) => ({ critical_obligation: unknown, explicit_low_impact: unknown, time_sensitive_consequence: unknown,
  goal_matches: [], date_mentions: [], duration_mentions: [], questions: [], ...patch });
/** DC-010's provider-backed classification, with a scripted provider. */
async function aiClassify(owner, taskId, output = model(), now = new Date(), gate) {
  const provider = FakeProvider.returning(output);
  const ports = createClassificationPorts(db, {
    extractEvidence: async input => {
      if (gate) { gate.started(); await gate.released; }
      return classifyEvidence(input, { provider, config: testConfig });
    },
    now: () => now,
  });
  return classifyTask(ports, owner, taskId);
}
const detail = (owner, id) => request(owner,'GET','/tasks/'+id,200);
const inputs = async id => (await sql('SELECT * FROM classification_inputs WHERE task_id=$1', [id])).rows[0];
const history = async id => (await sql('SELECT snapshot FROM classification_history WHERE task_id=$1 ORDER BY id', [id])).rows.map(r => r.snapshot);
async function newTask(fields, output, now) {
  const task = await request(a,'POST','/tasks',201,fields);
  const result = await aiClassify(a, task.id, output, now);
  return { task: (await detail(a, task.id)).task, result };
}

// --- acceptance ------------------------------------------------------------------------------
describe('clarification transitions a task into a real quadrant', () => {
  it('goal + "no deadline" answers move a needs-clarification task to Q2, with the task updated and versioned', async () => {
    const { task, result } = await newTask({ title: 'Study calculus' });
    expect(result.outcome).toBe('needs_clarification');
    expect((await inputs(task.id)).open_questions.map(q => q.id))
      .toEqual(['importance.goal_or_responsibility', 'importance.consequence', 'urgency.deadline']);

    const out = await request(a,'POST','/tasks/'+task.id+'/clarify',200,{ expected_version: task.version, answers: [
      { question_id: 'importance.goal_or_responsibility', answer: 'Pass the calculus course' },
      { question_id: 'urgency.deadline', answer: 'none' },
    ] });
    expect(out.classification).toMatchObject({ quadrant: 'Q2', state: 'classified', source: 'evidence_policy', important: true, urgent: false });
    expect(out.task).toMatchObject({ goal_id: GOAL, version: task.version + 1, classification_status: 'classified' });
    expect(out.classification.explanation).toMatch(/linked it to one of your active goals/);
    expect((await inputs(task.id)).open_questions).toEqual([]);
    expect((await history(task.id)).at(-1)).toMatchObject({ cause: 'clarification', current: { quadrant: 'Q2' } });
  });

  it('a deadline answer (local date) makes the clarified task urgent -> Q1', async () => {
    const { task } = await newTask({ title: 'Revise for the exam', goal_id: GOAL });
    const tomorrow = new Date(Date.now() + 24 * HOUR).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    const out = await request(a,'POST','/tasks/'+task.id+'/clarify',200,{ expected_version: task.version,
      answers: [{ question_id: 'urgency.deadline', answer: tomorrow }] });
    expect(out.classification.quadrant).toBe('Q1');
    // End of that local day (Istanbul, UTC+3) as a UTC instant.
    expect(out.task.due_at).toBe(`${tomorrow}T20:59:59.000Z`);
  });

  it("the user's deadline replaces a conflicting deadline written in the text", async () => {
    const { task } = await newTask({ title: 'Submit the form tomorrow', goal_id: GOAL, due_at: iso(200 * HOUR), duration_minutes: 30 },
      model({ date_mentions: [{ quote: 'tomorrow', kind: 'deadline' }] }));
    const before = await detail(a, task.id);
    expect(before.classification.state).toBe('needs_clarification');
    expect((await inputs(task.id)).open_questions.map(q => q.id)).toEqual(['evidence.unclear_deadline.0']);
    const later = new Date(Date.now() + 150 * HOUR).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
    const out = await request(a,'POST','/tasks/'+task.id+'/clarify',200,{ expected_version: before.task.version,
      answers: [{ question_id: 'evidence.unclear_deadline.0', answer: later }] });
    expect(out.classification).toMatchObject({ state: 'classified', quadrant: 'Q2', urgent: false });
    expect(out.task.due_at.slice(0, 10)).toBe(later);
    expect((await inputs(task.id)).ignore_text_deadline).toBe(true);
  });

  it('rejects closed questions, invalid answers, duplicates, stale versions and foreign tasks without changing anything', async () => {
    const { task } = await newTask({ title: 'Read chapter four' });
    const before = await detail(a, task.id);
    const clarify = (owner, status, body) => request(owner,'POST','/tasks/'+task.id+'/clarify',status,body);
    await clarify(a, 422, { expected_version: task.version, answers: [{ question_id: 'urgency.duration', answer: '60' }] });
    const bad = await clarify(a, 422, { expected_version: task.version, answers: [{ question_id: 'urgency.deadline', answer: 'soonish' }] });
    expect(bad.error.message).toMatch(/urgency\.deadline: Answer with a date/);
    await clarify(a, 422, { expected_version: task.version, answers: [
      { question_id: 'urgency.deadline', answer: 'none' }, { question_id: 'urgency.deadline', answer: 'none' }] });
    await clarify(a, 409, { expected_version: task.version + 5, answers: [{ question_id: 'urgency.deadline', answer: 'none' }] });
    await clarify(b, 404, { expected_version: task.version, answers: [{ question_id: 'urgency.deadline', answer: 'none' }] });
    expect(await detail(a, task.id)).toEqual(before);
  });
});

describe('locks survive updates; unlocking restores the policy', () => {
  let task;
  it('locked importance survives a deadline change and a context change', async () => {
    ({ task } = await newTask({ title: 'Practice integrals', goal_id: GOAL, due_at: iso(120 * HOUR), duration_minutes: 60 }));
    expect((await detail(a, task.id)).classification.quadrant).toBe('Q2');

    const locked = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version, important: false });
    expect(locked).toMatchObject({ important: false, important_lock: true, urgent_lock: false, quadrant: 'Q4', source: 'evidence_policy' });

    // Deadline moves inside 48h: urgency follows the deadline, importance stays locked.
    const current = (await detail(a, task.id)).task;
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: current.version, due_at: iso(20 * HOUR) });
    let c = (await detail(a, task.id)).classification;
    expect(c).toMatchObject({ important: false, important_lock: true, urgent: true, quadrant: 'Q3', stale: false });

    // Context change (goal deactivated): the profile marks classifications stale; access refreshes them.
    const profile = await request(a,'GET','/me',200);
    await request(a,'PATCH','/me',200,{ expected_version: profile.version, goals: [{ id: GOAL, title: 'Pass the calculus course', description: null, active: false }] });
    c = (await detail(a, task.id)).classification;
    expect(c).toMatchObject({ important: false, important_lock: true, quadrant: 'Q3', stale: false, context_version: profile.context_version + 1 });
    const restored = await request(a,'GET','/me',200);
    await request(a,'PATCH','/me',200,{ expected_version: restored.version, goals: [{ id: GOAL, title: 'Pass the calculus course', description: null, active: true }] });
  });

  it('return to automatic: unlocking importance restores the policy decision', async () => {
    const current = (await detail(a, task.id)).task;
    const unlocked = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: current.version, important_lock: false });
    expect(unlocked).toMatchObject({ important: true, important_lock: false, urgent: true, quadrant: 'Q1' });
    expect(unlocked.reason_codes).toContain('importance.goal_contribution');
  });

  it('a quadrant sets and locks both dimensions (source manual); unlocking one hands it back to the policy', async () => {
    let current = (await detail(a, task.id)).task;
    const q4 = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: current.version, quadrant: 'Q4' });
    expect(q4).toMatchObject({ quadrant: 'Q4', source: 'manual', important_lock: true, urgent_lock: true });
    current = (await detail(a, task.id)).task;
    const back = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: current.version, urgent_lock: false });
    expect(back).toMatchObject({ important: false, important_lock: true, urgent: true, urgent_lock: false, quadrant: 'Q3', source: 'evidence_policy' });
  });

  it('rejects contradictory or empty priority changes', async () => {
    const current = (await detail(a, task.id)).task;
    const priority = (status, body) => request(a,'PATCH','/tasks/'+task.id+'/priority',status,{ expected_version: current.version, ...body });
    await priority(422, { important: true, important_lock: false });
    await priority(422, { important: false }); // already locked to false: no change
    await priority(409, { expected_version: current.version + 9, important: true });
    await request(b,'PATCH','/tasks/'+task.id+'/priority',404,{ expected_version: current.version, important: true });
  });
});

describe('time-based refresh', () => {
  it('an approaching deadline changes urgency, with a visible explanation and history record', async () => {
    const now = new Date();
    const { task } = await newTask({ title: 'Submit the calculus worksheet', goal_id: GOAL, due_at: iso(72 * HOUR, now.getTime()), duration_minutes: 60 }, model(), now);
    expect((await detail(a, task.id)).classification.quadrant).toBe('Q2');
    // Capacity was used, so the next check is within a day; the deadline itself enters the window 24h after creation.
    expect(Date.parse((await inputs(task.id)).refresh_due_at)).toBeLessThanOrEqual(now.getTime() + 24 * HOUR + 1000);

    const counts = await refreshDueClassifications(db, new Date(now.getTime() + 25 * HOUR));
    expect(counts.changed).toBeGreaterThanOrEqual(1);
    const c = (await sql('SELECT quadrant, explanation, reason_codes FROM classifications WHERE task_id=$1', [task.id])).rows[0];
    expect(c.quadrant).toBe('Q1');
    expect(c.explanation).toMatch(/^Updated automatically: Q2 Schedule → Q1 Do first\. .*within 48 hours/);
    expect(c.reason_codes).toContain('lifecycle.updated_automatically');
    expect((await history(task.id)).at(-1)).toMatchObject({ cause: 'scheduled_refresh', previous: { quadrant: 'Q2' }, current: { quadrant: 'Q1' } });
  });

  it('opening the task list refreshes due classifications first, so the quadrant filter is current', async () => {
    const { task } = await newTask({ title: 'Return the library book', goal_id: GOAL, due_at: iso(150 * HOUR), duration_minutes: 30 });
    expect((await detail(a, task.id)).classification.quadrant).toBe('Q2');
    // Time passes (simulated): the deadline is now 20 hours away and the refresh time has been reached.
    await sql("UPDATE tasks SET due_at=now()+interval '20 hours' WHERE id=$1", [task.id]);
    await sql("UPDATE classification_inputs SET refresh_due_at=now()-interval '1 second' WHERE task_id=$1", [task.id]);
    const page = await request(a,'GET','/tasks?quadrant=Q1&limit=50',200);
    expect(page.items.map(t => t.id)).toContain(task.id);
    const c = (await detail(a, task.id)).classification;
    expect(c.explanation).toMatch(/^Updated automatically: Q2 Schedule → Q1 Do first\./);
    expect((await history(task.id)).at(-1)).toMatchObject({ cause: 'access_refresh' });
    // Another owner's list never touches this owner's tasks.
    expect((await request(b,'GET','/tasks?limit=50',200)).items.map(t => t.id)).not.toContain(task.id);
  });

  it('a refresh that changes nothing writes no history; a task that is not due is not touched', async () => {
    const { task } = await newTask({ title: 'Plan the study group', goal_id: GOAL, due_at: iso(200 * HOUR), duration_minutes: 30 });
    const before = (await history(task.id)).length;
    await detail(a, task.id); // not due: nothing happens
    await sql('UPDATE classifications SET stale=true WHERE task_id=$1', [task.id]);
    await detail(a, task.id); // stale: re-evaluated on access, same outcome
    expect((await history(task.id)).length).toBe(before);
    expect((await detail(a, task.id)).classification.stale).toBe(false);
  });
});

describe('the calendar never moves because the quadrant changed', () => {
  it('a saved block keeps its times and version through priority, clarification, edits and refreshes', async () => {
    const { task } = await newTask({ title: 'Write the lab report' });
    await sql("INSERT INTO schedule_blocks(owner_id,task_id,start_at,end_at,source,locked) VALUES ($1,$2,$3,$4,'manual',false)",
      [a, task.id, iso(30 * HOUR), iso(31 * HOUR)]);
    const block = async () => (await sql('SELECT id,start_at,end_at,version,source,locked FROM schedule_blocks WHERE task_id=$1', [task.id])).rows[0];
    const original = await block();

    let current = (await detail(a, task.id)).task;
    await request(a,'POST','/tasks/'+task.id+'/clarify',200,{ expected_version: current.version, answers: [
      { question_id: 'importance.goal_or_responsibility', answer: GOAL }, { question_id: 'urgency.deadline', answer: 'none' }] });
    current = (await detail(a, task.id)).task;
    await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: current.version, quadrant: 'Q1' });
    current = (await detail(a, task.id)).task;
    await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: current.version, important_lock: false, urgent_lock: false });
    current = (await detail(a, task.id)).task;
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: current.version, due_at: iso(10 * HOUR) });
    await refreshDueClassifications(db, new Date(Date.now() + 48 * HOUR));
    expect(await block()).toEqual(original);
    expect((await detail(a, task.id)).block).toMatchObject({ id: original.id, version: Number(original.version) });
  });
});

describe('bounded history', () => {
  it(`keeps at most ${HISTORY_LIMIT} change records per task, newest first`, async () => {
    const { task } = await newTask({ title: 'Toggle priority', goal_id: GOAL });
    let version = (await detail(a, task.id)).task.version;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
      await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: version, important: i % 2 === 0 ? false : true });
      version += 1;
    }
    const records = await history(task.id);
    expect(records).toHaveLength(HISTORY_LIMIT);
    expect(records.at(-1)).toMatchObject({ cause: 'user_priority', current: { important: false } });
  });
});

describe('evidence and plans', () => {
  it('a text edit marks the evidence outdated: no deterministic refresh until a new extraction', async () => {
    const { task } = await newTask({ title: 'Draft the essay', goal_id: GOAL, due_at: iso(100 * HOUR), duration_minutes: 60 });
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: task.version, title: 'Draft the history essay' });
    expect((await detail(a, task.id)).classification.stale).toBe(true);
    expect((await inputs(task.id)).evidence_outdated).toBe(true);
    await refreshDueClassifications(db, new Date(Date.now() + 90 * HOUR));
    expect((await detail(a, task.id)).classification.stale).toBe(true); // still waiting for DC-010
    expect((await aiClassify(a, task.id)).outcome).toBe('classified');
    expect((await inputs(task.id)).evidence_outdated).toBe(false);
  });

  it('a text edit on a needs-clarification task marks it stale too', async () => {
    const { task } = await newTask({ title: 'Something vague' });
    expect((await detail(a, task.id)).classification.state).toBe('needs_clarification');
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: task.version, notes: 'More detail now' });
    expect((await detail(a, task.id)).classification).toMatchObject({ state: 'needs_clarification', stale: true });
  });

  it('a hand-prioritised task (no provider extraction) stays manual and never calls a provider', async () => {
    const task = await request(b,'POST','/tasks',201,{ title: 'Water the plants' });
    const q2 = await request(b,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version, quadrant: 'Q2' });
    expect(q2).toMatchObject({ state: 'classified', source: 'manual', quadrant: 'Q2', policy_version: null, model_id: null, evidence: null });
    const half = await request(b,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version + 1, urgent_lock: false });
    expect(half).toMatchObject({ state: 'manual_required', important: true, urgent: null, quadrant: null, source: null });
    expect((await sql('SELECT count(*)::int AS n FROM jobs WHERE owner_id=$1', [b])).rows[0].n).toBe(0);
  });
});

// --- review PR #16 (B): outdated evidence must never look current ----------------------------
describe('review PR #16: after a text edit, the old classification never looks current', () => {
  const c = async id => (await sql('SELECT important, urgent, quadrant, state, source, stale, important_lock, urgent_lock, reason_codes, explanation FROM classifications WHERE task_id=$1', [id])).rows[0];

  it('a priority lock applies at once but keeps the classification stale until DC-010 classifies the new text', async () => {
    const { task } = await newTask({ title: 'Prepare the slides', goal_id: GOAL, due_at: iso(150 * HOUR), duration_minutes: 60 });
    expect(await c(task.id)).toMatchObject({ quadrant: 'Q2', stale: false });
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: task.version, title: 'Prepare the slides and the speech' });
    expect((await c(task.id)).stale).toBe(true);

    // B's repro: lock one dimension after the text edit.
    const locked = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version + 1, important: false });
    expect(locked).toMatchObject({ important: false, important_lock: true, urgent: false, urgent_lock: false, quadrant: 'Q4', stale: true });
    expect(locked.reason_codes).toContain('lifecycle.awaiting_reclassification');
    expect(locked.explanation).toMatch(/text changed/);
    expect(await inputs(task.id)).toMatchObject({ evidence_outdated: true, open_questions: [], refresh_due_at: null });
    expect((await detail(a, task.id)).classification.stale).toBe(true); // access does not refresh from old evidence
    await refreshDueClassifications(db, new Date(Date.now() + 200 * HOUR));
    expect((await c(task.id)).stale).toBe(true); // neither does the daily job

    // Both dimensions locked: the result no longer depends on the evidence, so it is current.
    const both = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version + 2, urgent: true });
    expect(both).toMatchObject({ quadrant: 'Q3', source: 'manual', stale: false });

    // Unlock one again: it would depend on the old text -> stale again.
    const back = await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version + 3, urgent_lock: false });
    expect(back).toMatchObject({ important: false, important_lock: true, urgent_lock: false, stale: true });

    // DC-010 extracts the new text: current again, the lock respected, the flag cleared.
    expect((await aiClassify(a, task.id)).outcome).toBe('classified');
    expect(await c(task.id)).toMatchObject({ important: false, important_lock: true, stale: false, quadrant: 'Q4' });
    expect((await inputs(task.id)).evidence_outdated).toBe(false);
  });

  it('clarify after a text edit is rejected (409) and changes nothing; the old questions are cleared', async () => {
    const { task } = await newTask({ title: 'Something to sort out' });
    expect((await inputs(task.id)).open_questions.length).toBeGreaterThan(0);
    await request(a,'PATCH','/tasks/'+task.id,200,{ expected_version: task.version, notes: 'Now with more detail' });
    expect((await inputs(task.id)).open_questions).toEqual([]);
    const before = await detail(a, task.id);
    const response = await request(a,'POST','/tasks/'+task.id+'/clarify',409,{ expected_version: task.version + 1,
      answers: [{ question_id: 'urgency.deadline', answer: 'none' }] });
    expect(response.error).toMatchObject({ code: 'VERSION_CONFLICT', message: expect.stringMatching(/text changed/) });
    expect(await detail(a, task.id)).toEqual(before);
    expect(before.classification).toMatchObject({ state: 'needs_clarification', stale: true });
  });

  it('a hand-prioritised task is unaffected: its result never depended on extracted evidence', async () => {
    const task = await request(b,'POST','/tasks',201,{ title: 'Call the plumber' });
    await request(b,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version, quadrant: 'Q1' });
    await request(b,'PATCH','/tasks/'+task.id,200,{ expected_version: task.version + 1, title: 'Call the plumber today' });
    const unlocked = await request(b,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version + 2, urgent_lock: false });
    expect(unlocked).toMatchObject({ state: 'manual_required', important: true, urgent: null, stale: false, policy_version: null });
  });
});

// --- concurrency -----------------------------------------------------------------------------
describe('concurrency', () => {
  it('two priority changes with the same version: exactly one wins', async () => {
    const { task } = await newTask({ title: 'Concurrent priority', goal_id: GOAL });
    const results = await Promise.all([true, false].map(important =>
      send(a,'PATCH','/tasks/'+task.id+'/priority',{ expected_version: task.version, important })));
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const winner = results.find(r => r.statusCode === 200).json();
    expect((await detail(a, task.id)).classification.important).toBe(winner.important);
  });

  it('a clarification racing a task edit with the same version: exactly one wins', async () => {
    const { task } = await newTask({ title: 'Concurrent clarify' });
    const results = await Promise.all([
      send(a,'POST','/tasks/'+task.id+'/clarify',{ expected_version: task.version, answers: [{ question_id: 'urgency.deadline', answer: 'none' }] }),
      send(a,'PATCH','/tasks/'+task.id,{ expected_version: task.version, notes: 'Edited at the same time' }),
    ]);
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
  });

  it('the daily refresh racing a user lock never loses the lock', async () => {
    const { task } = await newTask({ title: 'Refresh vs lock', goal_id: GOAL, due_at: iso(90 * HOUR), duration_minutes: 30 });
    for (const important of [false, true, false, true, false]) {
      await sql('UPDATE classifications SET stale=true WHERE task_id=$1', [task.id]);
      const version = (await detail(a, task.id)).task.version;
      await sql('UPDATE classifications SET stale=true WHERE task_id=$1', [task.id]);
      const [counts, response] = await Promise.all([
        refreshDueClassifications(db, new Date()),
        send(a,'PATCH','/tasks/'+task.id+'/priority',{ expected_version: version, important }),
      ]);
      expect(response.statusCode, response.body).toBe(200);
      expect(counts.examined).toBeGreaterThanOrEqual(0);
      const c = (await detail(a, task.id)).classification;
      expect(c).toMatchObject({ important, important_lock: true });
    }
  });

  it('a provider result that finishes after the user changed the priority is discarded (stale)', async () => {
    const task = await request(a,'POST','/tasks',201,{ title: 'Slow provider', goal_id: GOAL });
    let release, started;
    const inFlight = new Promise(resolve => { started = resolve; });
    const gate = { started, released: new Promise(resolve => { release = resolve; }) };
    const pending = aiClassify(a, task.id, model(), new Date(), gate);
    await inFlight; // the provider call has started with the old task version
    await request(a,'PATCH','/tasks/'+task.id+'/priority',200,{ expected_version: task.version, important: false });
    release();
    expect((await pending).outcome).toBe('stale');
    expect((await detail(a, task.id)).classification).toMatchObject({ important: false, important_lock: true });
  });
});
