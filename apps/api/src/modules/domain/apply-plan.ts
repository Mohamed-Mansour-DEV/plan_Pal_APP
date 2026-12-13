import { createHash } from 'node:crypto';
import type { Block, plan } from '@plan-pal/domain/planner';
import { advanceSchedule } from './availability.js';
import { checkVersion, DomainError, invalid, missing, type Client } from './http.js';
import { lockOpenTasks, lockQuadrants, profileForPlan } from './plan-inputs.js';
import { blockFields, validatePlacement } from './schedule.js';

export type PlanApply = { expected_version: number; selected_placement_ids: string[]; idempotency_key: string };
type Version = { id: string; version: number };
type Proposal = {
  version: string; created_at: Date; expires_at: Date; placements: ReturnType<typeof plan>['placements'];
  input_versions: { profile: number; context: number; schedule: number; tasks: Version[]; availability: Version[] };
};
const outdated = (reason: string) => new DomainError(409,'STALE_PROPOSAL',reason + ' Generate a new plan.');

async function checkInputs(client: Client, owner: string, profile: Awaited<ReturnType<typeof profileForPlan>>,
  snapshot: Proposal['input_versions']) {
  if (Number(profile.version) !== snapshot.profile || Number(profile.context_version) !== snapshot.context ||
      Number(profile.schedule_version) !== snapshot.schedule) throw outdated('Profile, context or schedule changed.');

  const tasks = await lockOpenTasks(client,owner);
  const versions = new Map(tasks.map(t => [t.id,t.version]));
  if (tasks.length !== snapshot.tasks.length || snapshot.tasks.some(t => versions.get(t.id) !== t.version)) {
    throw outdated('Open tasks changed.');
  }
  const quadrants = await lockQuadrants(client,owner,profile.context_version);
  const windows = await client.query(`
    SELECT a.id FROM availability a JOIN jsonb_to_recordset($2::jsonb) AS v(id uuid, version bigint)
      ON a.id=v.id AND a.version=v.version
    WHERE a.owner_id=$1 ORDER BY a.id FOR UPDATE OF a`,[owner,JSON.stringify(snapshot.availability)]);
  if (windows.rowCount !== snapshot.availability.length) throw outdated('Availability changed.');
  return { versions, quadrants };
}

// The owner lock protects the whole batch. Each subsequent check sees earlier
// writes, including the gap they reserve on both sides inside the same window.
async function savePlacement(client: Client, owner: string, p: Proposal['placements'][number], gap: number) {
  await validatePlacement(client,owner,p.task_id,p.start_at,p.end_at);
  const args = [owner,p.task_id,p.start_at,p.end_at];
  const conflict = await client.query(`
    SELECT 1 FROM availability a JOIN schedule_blocks b ON a.owner_id=b.owner_id
      AND b.start_at<a.end_at AND b.end_at>a.start_at
    WHERE a.owner_id=$1 AND b.task_id<>$2 AND a.start_at<=$3 AND a.end_at>=$4
      AND b.start_at<$4::timestamptz + $5 * interval '1 minute'
      AND b.end_at>$3::timestamptz - $5 * interval '1 minute' LIMIT 1`,[...args,gap]);
  if (conflict.rowCount) throw new DomainError(409,'TIME_CONFLICT','The planning gap no longer fits.');
  const { rows } = await client.query<Block>(`
    INSERT INTO schedule_blocks AS b(owner_id,task_id,start_at,end_at,source,locked)
    VALUES ($1,$2,$3,$4,'auto',false)
    ON CONFLICT (task_id) DO UPDATE SET start_at=excluded.start_at,end_at=excluded.end_at,version=b.version+1
      WHERE b.owner_id=excluded.owner_id AND b.source='auto' AND NOT b.locked
    RETURNING ${blockFields}`,args);
  if (!rows[0]) throw outdated('A block is protected.');
  return rows[0];
}

// Caller supplies the route transaction and DC-002 validated input.
export async function applyPlan(client: Client, owner: string, id: string, data: PlanApply, clock = () => new Date()) {
  const profile = await profileForPlan(client,owner);
  const proposalId = id.toLowerCase();
  const selected = new Set(data.selected_placement_ids.map(value => value.toLowerCase()));
  if (selected.size !== data.selected_placement_ids.length) throw invalid();
  const hash = createHash('sha256').update(JSON.stringify([
    'applyPlan',proposalId,data.expected_version,[...selected].sort(),
  ])).digest('hex');
  const prior = (await client.query(
    'SELECT payload_hash,result FROM execution_records WHERE owner_id=$1 AND idempotency_key=$2',
    [owner,data.idempotency_key])).rows[0];
  if (prior) {
    if (prior.payload_hash !== hash) {
      throw new DomainError(409,'IDEMPOTENCY_KEY_REUSED','Use a new key for a different request.');
    }
    return prior.result;
  }

  const proposal = (await client.query<Proposal>(`
    SELECT version,created_at,expires_at,input_versions,placements FROM plan_proposals
    WHERE owner_id=$1 AND id=$2 FOR UPDATE`,[owner,proposalId])).rows[0];
  if (!proposal) throw missing();
  checkVersion(proposal.version,data.expected_version);
  if (proposal.expires_at <= clock()) throw new DomainError(409,'EXPIRED_PROPOSAL','Plan expired. Generate a new plan.');
  const placements = proposal.placements.filter(p => selected.has(p.id));
  if (placements.length !== selected.size) throw invalid();
  const snapshot = proposal.input_versions;
  const { versions, quadrants } = await checkInputs(client,owner,profile,snapshot);

  const blocks: Block[] = [];
  for (const p of placements) {
    const quadrant = quadrants.get(p.task_id);
    // DC-016 records the preview quadrant only in its deterministic explanation.
    if (!versions.has(p.task_id) || !quadrant || !p.explanation.startsWith(quadrant + ':')) {
      throw outdated('Task priority changed.');
    }
    // A plan-now preview starts at generation time; the ten-minute TTL bounds how far it can lag.
    if (Date.parse(p.start_at) < proposal.created_at.getTime()) throw outdated('A selected start is before the plan.');
    blocks.push(await savePlacement(client,owner,p,profile.planning_gap_minutes));
  }
  if (blocks.length) await advanceSchedule(client,owner);
  const result = { proposal_id:proposalId, blocks, schedule_version:snapshot.schedule + (blocks.length ? 1 : 0) };
  await client.query(`
    INSERT INTO execution_records(owner_id,idempotency_key,payload_hash,result) VALUES ($1,$2,$3,$4)`,
    [owner,data.idempotency_key,hash,result]);
  return result;
}
