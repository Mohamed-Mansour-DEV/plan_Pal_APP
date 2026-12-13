import type { FastifyInstance } from 'fastify';
import { plan, type Block, type Options } from '@plan-pal/domain/planner';
import type { DatabaseDependency } from '../../database.js';
import { readAvailabilitySnapshot } from './availability.js';
import { missing, route, type Client } from './http.js';
import { blockFields, validatePlacement } from './schedule.js';
import { lockOpenTasks, lockQuadrants, profileForPlan } from './plan-inputs.js';
import { applyPlan, type PlanApply } from './apply-plan.js';
import { localWeekBounds } from './time.js';

type Request = Options & { from?: string; to?: string };
type Version = { id: string; version: number };
const entity = ({ id,version }: Version) => ({ id,version });
const utc = (field: string) => `to_char(${field} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Caller supplies a transaction and a DC-002 validated request.
export async function createProposal(client: Client, owner: string, data: Request, clock = () => new Date()) {
  const profile = await profileForPlan(client,owner);
  const tasks = await lockOpenTasks(client,owner);
  const replan = (data.replan_task_ids ?? []).map(id => id.toLowerCase());
  const open = new Set(tasks.map(t => t.id));
  if (replan.some(id => !open.has(id))) throw missing();

  const quadrants = await lockQuadrants(client,owner,profile.context_version);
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
  route(app,db,'POST','/plans/:id/apply','applyPlan',200,(client,owner,req) =>
    applyPlan(client,owner,(req.params as { id: string }).id,req.body as PlanApply));
}
