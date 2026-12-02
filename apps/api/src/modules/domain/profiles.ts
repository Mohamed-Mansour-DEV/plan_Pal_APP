import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import type { DatabaseDependency } from '../../database.js';
import { checkVersion, invalid, lockProfile, missing, route, type Client } from './http.js';

type Entry = { id: string; title: string; description: string | null; active: boolean };
type Context = { timezone: string; planning_gap_minutes: number; goals: Entry[]; responsibilities: Entry[] };
export type UserProfile = Context & { owner_id: string; version: number; context_version: number };
type Patch = Partial<Context> & { expected_version: number };

export async function readOwnedProfile(client: Client, owner: string): Promise<UserProfile> {
  const { rows } = await client.query<UserProfile>(`
    SELECT owner_id, version::float8 AS version, timezone, planning_gap_minutes, context_version::float8 AS context_version,
      COALESCE((SELECT jsonb_agg(to_jsonb(g)-'owner_id' ORDER BY id) FROM profile_goals g WHERE owner_id=$1), '[]') AS goals,
      COALESCE((SELECT jsonb_agg(to_jsonb(r)-'owner_id' ORDER BY id) FROM profile_responsibilities r WHERE owner_id=$1), '[]') AS responsibilities
    FROM user_profiles WHERE owner_id=$1`, [owner]);
  return rows[0]!;
}

function normalize(entries: Entry[]) {
  const result = entries.map(entry => ({ ...entry, id: entry.id.toLowerCase(), title: entry.title.trim() }))
    .sort((a,b) => a.id.localeCompare(b.id));
  if (new Set(result.map(entry => entry.id)).size !== result.length) throw invalid();
  return result;
}

async function saveEntries(client: Client, owner: string, table: 'profile_goals' | 'profile_responsibilities', entries: Entry[]) {
  const ids = entries.map(entry => entry.id);
  // Keep omitted referenced goals available to existing tasks, but deactivate them.
  await client.query(`UPDATE ${table} SET active=false WHERE owner_id=$1 AND active`, [owner]);
  for (const entry of entries) {
    const result = await client.query(`
      INSERT INTO ${table}(owner_id,id,title,description,active) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title,description=EXCLUDED.description,active=EXCLUDED.active
      WHERE ${table}.owner_id=EXCLUDED.owner_id`, [owner, entry.id, entry.title, entry.description, entry.active]);
    if (result.rowCount !== 1) throw missing();
  }
  const reference = table === 'profile_goals'
    ? 'AND NOT EXISTS (SELECT 1 FROM tasks WHERE tasks.owner_id=$1 AND tasks.goal_id=profile_goals.id)' : '';
  await client.query(`DELETE FROM ${table} WHERE owner_id=$1 AND NOT (id=ANY($2::uuid[])) ${reference}`, [owner, ids]);
}

export function registerProfiles(app: FastifyInstance, db: DatabaseDependency) {
  route(app, db, 'GET', '/me', 'getMe', 200, async (client, owner) => {
    await lockProfile(client, owner);
    return readOwnedProfile(client, owner);
  });
  route(app, db, 'PATCH', '/me', 'patchMe', 200, async (client, owner, request) => {
    const patch = request.body as Patch;
    const locked = await lockProfile(client, owner);
    checkVersion(locked.version, patch.expected_version);
    const before = await readOwnedProfile(client, owner);
    if (patch.goals) await saveEntries(client, owner, 'profile_goals', normalize(patch.goals));
    if (patch.responsibilities) await saveEntries(client, owner, 'profile_responsibilities', normalize(patch.responsibilities));
    const timezone = patch.timezone ?? before.timezone;
    const gap = patch.planning_gap_minutes ?? before.planning_gap_minutes;
    const after = await readOwnedProfile(client, owner);
    if (timezone !== before.timezone || gap !== before.planning_gap_minutes ||
        !isDeepStrictEqual(before.goals, after.goals) || !isDeepStrictEqual(before.responsibilities, after.responsibilities)) {
      await client.query(`
        UPDATE user_profiles SET timezone=$2, planning_gap_minutes=$3, version=version+1, context_version=context_version+1
        WHERE owner_id=$1`, [owner, timezone, gap]);
      await client.query('UPDATE classifications SET stale=true WHERE owner_id=$1 AND state=\'classified\'', [owner]);
      return readOwnedProfile(client, owner);
    }
    return after;
  });
}
