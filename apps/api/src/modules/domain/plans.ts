import type { FastifyInstance } from 'fastify';
import { plan, type Block, type Options, type Task } from '@plan-pal/domain/planner';
import type { DatabaseDependency } from '../../database.js';
import { readAvailabilitySnapshot } from './availability.js';
import { lockProfile, missing, route, type Client } from './http.js';
import { blockFields, validatePlacement } from './schedule.js';
import { localWeekBounds } from './time.js';

type Request = Options & { from?: string; to?: string };
type Version = { id: string; version: number };
const entity = ({ id,version }: Version) => ({ id,version });
const utc = (field: string) => `to_char(${field} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Take the write lock before timezone validation. Upgrading concurrent FOR SHARE
// locks afterwards could deadlock two requests for the same owner.
async function profileForPlan(client: Client, owner: string) {
  const versions = await lockProfile(client,owner);
  const { rows } = await client.query<{ timezone: string; planning_gap_minutes: number }>(
    'SELECT timezone, planning_gap_minutes FROM user_profiles WHERE owner_id=$1',[owner]);
  return { ...versions, ...rows[0]! };
}

// Caller supplies a transaction and a DC-002 validated request.
export async function createProposal(client: Client, owner: string, data: Request, clock = () => new Date()) {
  const profile = await profileForPlan(client,owner);
  const tasks = (await client.query<Omit<Task,'quadrant'> & Version>(`
    SELECT id, version::float8 AS version, duration_minutes,
      ${utc('due_at')} AS due_at, ${utc('created_at')} AS created_at
    FROM tasks WHERE owner_id=$1 AND status='open' ORDER BY id FOR UPDATE`,[owner])).rows;
  const replan = (data.replan_task_ids ?? []).map(id => id.toLowerCase());
  const open = new Set(tasks.map(t => t.id));
  if (replan.some(id => !open.has(id))) throw missing();

  // A quadrant the user set by locking both dimensions does not depend on the
  // task text or the profile context, so a stale flag or an older context does
  // not make it outdated. Manual rows are never refreshed by DC-011, so without
  // this they would stay excluded after any profile or title edit.
  const classifications = await client.query<{ task_id: string; quadrant: Task['quadrant'] }>(`
    SELECT task_id, quadrant FROM classifications
    WHERE owner_id=$1 AND state='classified' AND quadrant IS NOT NULL AND (
      (NOT stale AND context_version=$2)
      OR (important_lock AND urgent_lock AND important IS NOT NULL AND urgent IS NOT NULL))
    ORDER BY task_id FOR UPDATE`,[owner,profile.context_version]);
  const quadrants = new Map(classifications.rows.map(c => [c.task_id,c.quadrant]));
  const now = clock();
  const range = data.from && data.to ? { from:data.from, to:data.to } : localWeekBounds(now,profile.timezone);
  const { intervals } = await readAvailabilitySnapshot(client,owner,range.from,range.to);
  // One block per task globally, including completed tasks and blocks outside the range.
  const blocks = (await client.query<Block>(`
    SELECT ${blockFields} FROM schedule_blocks WHERE owner_id=$1 ORDER BY start_at,id`,[owner])).rows;
  const result = plan({ ...data, ...range, replan_task_ids:replan, now:now.toISOString(),
    tasks: tasks.map(t => ({ ...t, quadrant: quadrants.get(t.id) ?? null })),
    availability:intervals, blocks, gapMinutes:profile.planning_gap_minutes });
  for (const p of result.placements) {
    await validatePlacement(client,owner,p.task_id,p.start_at,p.end_at);
  }
  const versions = { profile:Number(profile.version), context:Number(profile.context_version),
    schedule:Number(profile.schedule_version), tasks:tasks.map(entity), availability:intervals.map(entity) };
  const { rows } = await client.query(`
    INSERT INTO plan_proposals(owner_id,input_versions,placements,unchanged_blocks,unplaced,warnings,created_at,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$7::timestamptz + interval '10 minutes')
    RETURNING id,owner_id,version::float8 AS version,input_versions,placements,unchanged_blocks,
      unplaced,warnings,${utc('expires_at')} AS expires_at`,
    [owner,versions,JSON.stringify(result.placements),JSON.stringify(result.unchanged_blocks),
      JSON.stringify(result.unplaced),JSON.stringify(result.warnings),now.toISOString()]);
  return rows[0];
}

export function registerPlans(app: FastifyInstance, db: DatabaseDependency) {
  route(app,db,'POST','/plans','createPlan',200,(client,owner,req) =>
    createProposal(client,owner,req.body as Request),profileForPlan);
}
