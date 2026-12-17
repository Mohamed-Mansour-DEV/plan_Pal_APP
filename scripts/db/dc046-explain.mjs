// Shared by the DC-046 measurement script and the DB tests: records the REAL SQL the API runs for an
// operation so it can be EXPLAINed, instead of keeping hand-copied statements that could drift.
import { PostgresDatabase } from '../../apps/api/src/database.ts';

export const WEEK = { from: '2026-12-14T00:00:00.000Z', to: '2026-12-21T00:00:00.000Z' };

/** Database that records SELECT/WITH statements (text + values) while `capture` is an array. */
export class RecordingDatabase extends PostgresDatabase {
  capture = null;
  async transaction(run) {
    return super.transaction(async client => {
      if (!this.capture) return run(client);
      const original = client.query.bind(client);
      const recorded = this.capture;
      client.query = (text, values) => {
        if (typeof text === 'string' && /^\s*(WITH|SELECT)/i.test(text)) recorded.push({ text, values: values ?? [] });
        return original(text, values);
      };
      try { return await run(client); } finally { client.query = original; }
    });
  }
}

/** The owner-facing operations measured and plan-checked by DC-046. `call(owner, method, route, payload)` returns ms. */
export function operations(call, midCursor) {
  return {
    'GET /me (profile load)': o => call(o, 'GET', '/me'),
    'GET /lists': o => call(o, 'GET', '/lists'),
    'GET /tasks first page (login list load)': o => call(o, 'GET', '/tasks?limit=25'),
    'GET /tasks keyset page from mid-list cursor': async o => { const c = await midCursor(o); return call(o, 'GET', '/tasks?limit=25' + (c ? '&cursor=' + c : '')); },
    'GET /tasks?status=open first page': o => call(o, 'GET', '/tasks?limit=25&status=open'),
    'GET /tasks?quadrant=Q1 first page': o => call(o, 'GET', '/tasks?limit=25&quadrant=Q1'),
    'GET /schedule (one week)': o => call(o, 'GET', `/schedule?from=${WEEK.from}&to=${WEEK.to}`),
    'GET /availability (one week)': o => call(o, 'GET', `/availability?from=${WEEK.from}&to=${WEEK.to}`),
    'POST /plans (plan proposal)': o => call(o, 'POST', '/plans', { from: WEEK.from, to: WEEK.to }),
  };
}

const round = value => (value === null ? null : Math.round(value * 100) / 100);

/** Compact, content-free plan summary: scan nodes, buffers and time. */
export function summarizePlan(root, text) {
  const scans = [];
  const walk = node => {
    if (/Scan/.test(node['Node Type'])) {
      scans.push({ type: node['Node Type'], relation: node['Relation Name'] ?? null, index: node['Index Name'] ?? null,
        indexCond: node['Index Cond'] ?? node['Recheck Cond'] ?? null, loops: node['Actual Loops'] ?? null,
        rowsPerLoop: node['Actual Rows'] ?? null, removedByFilter: node['Rows Removed by Filter'] ?? 0 });
    }
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(root.Plan);
  const plan = root.Plan;
  return {
    statement: text.replace(/\s+/g, ' ').trim().slice(0, 140),
    executionMs: round(root['Execution Time'] ?? null), planningMs: round(root['Planning Time'] ?? null),
    sharedBuffers: (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0),
    scans,
    seqScans: scans.filter(s => s.type === 'Seq Scan').map(s => s.relation),
    // An index scan with no Index Cond reads the whole index: as bad as a seq scan for owner-first access.
    unboundedIndexScans: scans.filter(s => /Index/.test(s.type) && !s.indexCond).map(s => s.index),
  };
}

/** Runs EXPLAIN (ANALYZE, BUFFERS) for each recorded statement inside a rolled-back transaction. */
export async function explainAll(pool, statements, { noSeqScan = false } = {}) {
  const summaries = [];
  for (const { text, values } of statements) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout = '120s'");
      if (noSeqScan) await client.query('SET LOCAL enable_seqscan = off');
      const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${text}`, values);
      summaries.push(summarizePlan(rows[0]['QUERY PLAN'][0], text));
    } catch (error) {
      summaries.push({ error: error.code ?? 'EXPLAIN_FAILED', statement: text.replace(/\s+/g, ' ').trim().slice(0, 140) });
    } finally { await client.query('ROLLBACK'); client.release(); }
  }
  return summaries;
}
