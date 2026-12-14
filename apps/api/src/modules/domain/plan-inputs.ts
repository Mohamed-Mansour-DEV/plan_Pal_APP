import type { Task } from '@plan-pal/domain/planner';
import { lockProfile, type Client } from './http.js';

type Version = { id: string; version: number };
export const utc = (field: string) => `to_char(${field} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

// Take the write lock before timezone validation. Upgrading concurrent FOR SHARE
// locks afterwards could deadlock two requests for the same owner.
export async function profileForPlan(client: Client, owner: string) {
  const versions = await lockProfile(client,owner);
  const { rows } = await client.query<{ timezone: string; planning_gap_minutes: number }>(
    'SELECT timezone, planning_gap_minutes FROM user_profiles WHERE owner_id=$1',[owner]);
  return { ...versions, ...rows[0]! };
}

export async function lockOpenTasks(client: Client, owner: string) {
  return (await client.query<Omit<Task,'quadrant'> & Version>(`
    SELECT id, version::float8 AS version, duration_minutes,
      ${utc('due_at')} AS due_at, ${utc('created_at')} AS created_at
    FROM tasks WHERE owner_id=$1 AND status='open' ORDER BY id FOR UPDATE`,[owner])).rows;
}

export async function lockQuadrants(client: Client, owner: string, context: string) {
  // A quadrant the user set by locking both dimensions does not depend on the
  // task text or the profile context, so a stale flag or an older context does
  // not make it outdated. Manual rows are never refreshed by DC-011, so without
  // this they would stay excluded after any profile or title edit.
  const classifications = await client.query<{ task_id: string; quadrant: Task['quadrant'] }>(`
    SELECT task_id, quadrant FROM classifications
    WHERE owner_id=$1 AND state='classified' AND quadrant IS NOT NULL AND (
      (NOT stale AND context_version=$2)
      OR (important_lock AND urgent_lock AND important IS NOT NULL AND urgent IS NOT NULL))
    ORDER BY task_id FOR UPDATE`,[owner,context]);
  return new Map(classifications.rows.map(c => [c.task_id,c.quadrant]));
}
