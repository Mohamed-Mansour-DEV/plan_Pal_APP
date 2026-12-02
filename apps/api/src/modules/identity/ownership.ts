import type pg from 'pg';
import type { Identity } from './auth.js';

// Fixed identifiers only; every lookup includes server-verified ownership.
const resources = {
  tasks: 'tasks', lists: 'task_lists', goals: 'profile_goals',
  responsibilities: 'profile_responsibilities', availability: 'availability',
  schedule: 'schedule_blocks', plans: 'plan_proposals', commands: 'command_drafts', jobs: 'jobs',
} as const;
export type OwnedResource = keyof typeof resources;
export type OwnedReference = Readonly<{ kind: OwnedResource; id: string }>;
const referenceFields: Readonly<Record<string, OwnedResource>> = {
  task_id: 'tasks', selected_task_id: 'tasks', goal_id: 'goals', list_id: 'lists',
  target_list_id: 'lists', block_id: 'schedule', responsibility_id: 'responsibilities',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function ownedReferences(value: unknown): OwnedReference[] {
  const references: OwnedReference[] = [];
  const pending: unknown[] = [value];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== 'object') continue;
    for (const [key, item] of Object.entries(current)) {
      const kind = Object.hasOwn(referenceFields, key) ? referenceFields[key] : undefined;
      const candidates = key === 'replan_task_ids' && Array.isArray(item) ? item : kind && item !== null ? [item] : [];
      for (const id of candidates) {
        if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Invalid resource reference.');
        references.push({ kind: key === 'replan_task_ids' ? 'tasks' : kind as OwnedResource, id });
      }
      if (item && typeof item === 'object') pending.push(item);
    }
  }
  return [...new Map(references.map(item => [`${item.kind}:${item.id.toLowerCase()}`,item])).values()];
}
export async function ownsResource(client: Pick<pg.Pool, 'query'>, identity: Identity, kind: OwnedResource, id: string): Promise<boolean> {
  if (!Object.hasOwn(resources, kind)) throw new Error('Unknown owned resource.');
  const table = resources[kind];
  if (!table) throw new Error('Unknown owned resource.');
  const result = await client.query(`SELECT 1 FROM ${table} WHERE owner_id = $1 AND id = $2`, [identity.ownerId, id]);
  return result.rowCount === 1;
}
// Domain handlers must keep this predicate on the mutation itself, inside the
// same transaction as dependent writes. An earlier ownsResource is not a lock.
export const ownershipContract = 'Every SELECT/UPDATE/DELETE uses owner_id from request.identity; INSERT derives it from request.identity. Foreign IDs are checked in the same transaction. Missing and foreign IDs both return NOT_FOUND.';
