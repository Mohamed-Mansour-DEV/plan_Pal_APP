// DC-046 representative skewed dataset. Synthetic only; deterministic owner ids; no real data.
// Used by the measurement script (full size) and the DB tests (small size, same shape).
export const SCALES = {
  // 100,000 owners / about 2.8M tasks. Chosen so total rows and per-owner skew are large enough for
  // planner statistics to matter. It is ~0.14% of the 2B-row target model: never a target claim.
  full: { whale: [10, 100000, 3000], hot: [200, 5000, 300], mid: [4000, 100, 10], smallOwners: 95790, smallMax: 7 },
  // Same shape, tiny: used by CI-friendly tests. Proves behaviour, not performance.
  tiny: { whale: [1, 600, 40], hot: [3, 120, 12], mid: [20, 12, 3], smallOwners: 60, smallMax: 5 },
};

export function ownerCount(scale) {
  return scale.whale[0] + scale.hot[0] + scale.mid[0] + scale.smallOwners;
}

/** SQL expression for the deterministic owner uuid of 1-based owner number n; a different prefix gives a disjoint owner set (second shard). */
export const ownerExpr = prefix => `md5('${prefix}' || n)::uuid`;

export async function seedDataset(client, scale, log = () => {}, prefix = 'planpal-dc046-owner-') {
  const [wN, wTasks, wBlocks] = scale.whale, [hN, hTasks, hBlocks] = scale.hot, [mN, mTasks, mBlocks] = scale.mid;
  const total = ownerCount(scale);
  const hotEnd = wN + hN, midEnd = hotEnd + mN;
  const step = async (label, sql, params = []) => {
    const started = performance.now();
    const result = await client.query(sql, params);
    log(`${label}: ${result.rowCount ?? 0} rows, ${((performance.now() - started) / 1000).toFixed(1)}s`);
  };
  await client.query('SET synchronous_commit = off');
  await client.query('DROP SCHEMA IF EXISTS dc046_seed CASCADE');
  await client.query('CREATE SCHEMA dc046_seed');
  await step('owner plan', `
    CREATE TABLE dc046_seed.owners AS
    SELECT n, ${ownerExpr(prefix)} AS owner_id,
      CASE WHEN n <= ${wN} THEN 'whale' WHEN n <= ${hotEnd} THEN 'hot' WHEN n <= ${midEnd} THEN 'mid' ELSE 'small' END AS tier,
      CASE WHEN n <= ${wN} THEN ${wTasks} WHEN n <= ${hotEnd} THEN ${hTasks} WHEN n <= ${midEnd} THEN ${mTasks}
        ELSE 1 + (abs(hashtext(n::text)) % ${scale.smallMax}) END AS task_count,
      CASE WHEN n <= ${wN} THEN ${wBlocks} WHEN n <= ${hotEnd} THEN ${hBlocks} WHEN n <= ${midEnd} THEN ${mBlocks} ELSE 2 END AS block_cap
    FROM generate_series(1, ${total}) n`);
  // The timezone trigger costs ~230 ms per row on this host (see migration 007); the seeded names are all valid.
  await client.query('ALTER TABLE user_profiles DISABLE TRIGGER profile_timezone');
  await step('profiles (+Inbox trigger)', `
    INSERT INTO user_profiles(owner_id, timezone)
    SELECT owner_id, (ARRAY['UTC','Europe/Istanbul','America/New_York'])[1 + n % 3] FROM dc046_seed.owners`);
  await client.query('ALTER TABLE user_profiles ENABLE TRIGGER profile_timezone');
  await step('goals', `
    INSERT INTO profile_goals(owner_id, title) SELECT owner_id, 'Goal ' || g FROM dc046_seed.owners
    CROSS JOIN generate_series(1, 2) g WHERE tier IN ('whale','hot','mid')`);
  await step('consents', `
    INSERT INTO consents(owner_id, ai_sharing, document_version) SELECT owner_id, false, 'synthetic-v1' FROM dc046_seed.owners WHERE n % 2 = 0`);
  await step('tasks', `
    INSERT INTO tasks(owner_id, list_id, title, duration_minutes, due_at, status, created_at, updated_at, completed_at)
    SELECT o.owner_id, l.id, 'Task ' || o.n || '-' || g, 15 + (g % 8) * 15,
      CASE WHEN g % 5 < 2 THEN now() + ((g % 60) || ' days')::interval END,
      s.status, s.ts, s.ts, CASE WHEN s.status = 'completed' THEN s.ts END
    FROM dc046_seed.owners o
    JOIN task_lists l ON l.owner_id = o.owner_id AND l.is_inbox
    CROSS JOIN LATERAL generate_series(1, o.task_count) g
    CROSS JOIN LATERAL (SELECT CASE WHEN g % 10 < 3 THEN 'completed' ELSE 'open' END AS status,
      now() - make_interval(mins => ((g::bigint * 7919 + o.n) % 1000000)::int) AS ts) s`);
  await step('classifications', `
    INSERT INTO classifications(task_id, owner_id, important, urgent, quadrant, state, source, policy_version, context_version, classified_at, stale)
    SELECT t.id, t.owner_id, k.important, k.urgent,
      CASE WHEN k.state <> 'classified' THEN NULL WHEN k.important AND k.urgent THEN 'Q1' WHEN k.important THEN 'Q2' WHEN k.urgent THEN 'Q3' ELSE 'Q4' END,
      k.state, CASE WHEN k.state = 'classified' THEN 'evidence_policy' END, CASE WHEN k.state = 'manual_required' THEN NULL ELSE 'dc010-v1' END,
      1, CASE WHEN k.state = 'classified' THEN t.created_at END, (k.h % 100 = 0 AND k.state = 'classified')
    FROM tasks t CROSS JOIN LATERAL (
      SELECT abs(hashtext(t.id::text)) AS h,
        CASE WHEN abs(hashtext(t.id::text)) % 100 < 60 THEN 'classified' WHEN abs(hashtext(t.id::text)) % 100 < 75 THEN 'needs_clarification' ELSE 'manual_required' END AS state,
        CASE WHEN abs(hashtext(t.id::text)) % 100 < 60 THEN (abs(hashtext(t.id::text)) / 100) % 2 = 0 END AS important,
        CASE WHEN abs(hashtext(t.id::text)) % 100 < 60 THEN (abs(hashtext(t.id::text)) / 200) % 2 = 0 END AS urgent) k`);
  await step('classification inputs', `
    INSERT INTO classification_inputs(task_id, owner_id, refresh_due_at)
    SELECT c.task_id, c.owner_id, CASE WHEN abs(hashtext(c.task_id::text)) % 100 = 0 THEN now() - interval '1 day' ELSE now() + interval '20 days' END
    FROM classifications c WHERE c.state = 'classified' AND abs(hashtext(c.task_id::text)) % 10 = 0`);
  await step('classification history', `
    INSERT INTO classification_history(owner_id, task_id, snapshot, recorded_at)
    SELECT c.owner_id, c.task_id, jsonb_build_object('quadrant', c.quadrant, 'state', c.state), c.classified_at + (r * interval '1 hour')
    FROM classifications c CROSS JOIN generate_series(0, 1) r
    WHERE c.state = 'classified' AND (r = 0 OR abs(hashtext(c.task_id::text)) % 5 = 0)`);
  await step('schedule blocks', `
    INSERT INTO schedule_blocks(owner_id, task_id, start_at, end_at, source)
    SELECT owner_id, id, timestamptz '2026-12-14 08:00+00' + (rn - 1) * interval '1 hour',
      timestamptz '2026-12-14 08:00+00' + (rn - 1) * interval '1 hour' + interval '30 minutes', 'auto'
    FROM (SELECT t.owner_id, t.id, o.block_cap, row_number() OVER (PARTITION BY t.owner_id ORDER BY t.id) AS rn
      FROM tasks t JOIN dc046_seed.owners o ON o.owner_id = t.owner_id WHERE t.status = 'open') x WHERE rn <= block_cap`);
  await step('availability', `
    INSERT INTO availability(owner_id, start_at, end_at)
    SELECT o.owner_id, timestamptz '2026-12-14 08:00+00' + d * interval '1 day', timestamptz '2026-12-14 20:00+00' + d * interval '1 day'
    FROM dc046_seed.owners o CROSS JOIN LATERAL generate_series(0, CASE WHEN o.tier IN ('whale','hot') THEN 119 WHEN o.tier = 'mid' THEN 13 ELSE 6 END) d`);
  await step('plan proposals', `
    INSERT INTO plan_proposals(owner_id, input_versions, placements, unplaced, created_at, expires_at)
    SELECT o.owner_id, '{}'::jsonb, '[]'::jsonb, '[]'::jsonb, now() - (p * interval '1 day'), now() - (p * interval '1 day') + interval '10 minutes'
    FROM dc046_seed.owners o CROSS JOIN LATERAL generate_series(1, CASE WHEN o.tier = 'whale' THEN 200 WHEN o.tier = 'hot' THEN 20 WHEN o.n % 3 = 0 THEN 2 ELSE 0 END) p`);
  await step('command drafts', `
    INSERT INTO command_drafts(owner_id, intent, payload, created_at, expires_at)
    SELECT o.owner_id, 'create_task', '{}'::jsonb, now() - (p * interval '2 days'), now() - (p * interval '2 days') + interval '10 minutes'
    FROM dc046_seed.owners o CROSS JOIN LATERAL generate_series(1, CASE WHEN o.tier IN ('whale','hot') THEN 30 WHEN o.n % 4 = 0 THEN 1 ELSE 0 END) p`);
  await step('execution records', `
    INSERT INTO execution_records(owner_id, idempotency_key, payload_hash, result, created_at, retain_until)
    SELECT o.owner_id, 'key-' || p, repeat('a', 64), '{}'::jsonb, now() - (p * interval '3 days'), now() - (p * interval '3 days') + interval '24 hours'
    FROM dc046_seed.owners o CROSS JOIN LATERAL generate_series(1, CASE WHEN o.tier IN ('whale','hot') THEN 40 WHEN o.n % 3 = 0 THEN 2 ELSE 0 END) p`);
  await step('jobs', `
    INSERT INTO jobs(owner_id, kind, state, source_version, context_version, attempt, max_attempts, result, error, created_at, updated_at)
    SELECT o.owner_id, 'classification', s.state, 1, 1, 1, 3,
      CASE WHEN s.state = 'succeeded' THEN '{}'::jsonb END, CASE WHEN s.state = 'failed' THEN '{}'::jsonb END,
      now() - (p * interval '1 hour'), now() - (p * interval '1 hour')
    FROM dc046_seed.owners o
    CROSS JOIN LATERAL generate_series(1, CASE WHEN o.tier = 'whale' THEN 2000 WHEN o.tier = 'hot' THEN 200 WHEN o.n % 3 = 0 THEN 2 ELSE 0 END) p
    CROSS JOIN LATERAL (SELECT (ARRAY['queued','running','succeeded','failed','cancelled'])[1 + p % 5] AS state) s`);
  await client.query('SET synchronous_commit = on');
  const started = performance.now();
  await client.query('ANALYZE');
  log(`analyze: ${((performance.now() - started) / 1000).toFixed(1)}s`);
}

export async function dropSeedSchema(client) {
  await client.query('DROP SCHEMA IF EXISTS dc046_seed CASCADE');
}

export async function summarize(client) {
  const tables = ['user_profiles', 'tasks', 'classifications', 'classification_inputs', 'classification_history', 'schedule_blocks',
    'availability', 'plan_proposals', 'command_drafts', 'execution_records', 'jobs'];
  const rows = {};
  for (const table of tables) rows[table] = Number((await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
  const tiers = (await client.query(`
    SELECT o.tier, count(DISTINCT o.owner_id)::int AS owners, count(t.id)::int AS tasks, max(c.n)::int AS max_tasks_per_owner
    FROM dc046_seed.owners o LEFT JOIN tasks t ON t.owner_id = o.owner_id
    LEFT JOIN LATERAL (SELECT o.task_count AS n) c ON true GROUP BY o.tier ORDER BY o.tier`)).rows;
  const size = (await client.query('SELECT pg_database_size(current_database())::bigint AS bytes')).rows[0].bytes;
  return { rows, tiers, databaseBytes: Number(size) };
}
