import type { FastifyInstance } from 'fastify';
import type { AvailabilitySnapshot } from '@plan-pal/domain/classification';
import type { DatabaseDependency } from '../../database.js';
import { checkVersion, DomainError, lockProfile, missing, route, type Client } from './http.js';

const conflict = () => new DomainError(409, 'TIME_CONFLICT', 'Availability conflicts with a window or saved block.');
export const intervalFields = `id, owner_id, version::float8 AS version,
  to_char(start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS start_at,
  to_char(end_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS end_at`;

// Read version and intervals in one statement so a concurrent edit cannot mix snapshots.
export async function readAvailabilitySnapshot(client: Client, owner: string, fromUtc: string, toUtc: string): Promise<AvailabilitySnapshot> {
  const { rows } = await client.query<AvailabilitySnapshot>(`
    SELECT owner_id, timezone, schedule_version::float8 AS version,
      ARRAY(SELECT row_to_json(w) FROM (
        SELECT ${intervalFields} FROM availability
        WHERE owner_id=$1 AND tstzrange(start_at,end_at,'[)') && tstzrange($2,$3,'[)')
        ORDER BY start_at,id
      ) w) AS intervals
    FROM user_profiles WHERE owner_id=$1`, [owner,fromUtc,toUtc]);
  return rows[0] ?? { owner_id: owner, timezone: 'UTC', version: 1, intervals: [] };
}

export async function advanceSchedule(client: Client, owner: string) {
  await client.query('UPDATE user_profiles SET schedule_version=schedule_version+1 WHERE owner_id=$1', [owner]);
}

export function registerAvailability(app: FastifyInstance, db: DatabaseDependency) {
  route(app,db,'GET','/availability','listAvailability',200,async (client,owner,req) => {
    const { from,to } = req.query as { from: string; to: string };
    const snapshot = await readAvailabilitySnapshot(client,owner,from,to);
    return { items: snapshot.intervals };
  }, rangeContext);

  route(app,db,'POST','/availability','createAvailability',201,async (client,owner,req) => {
    const { start_at,end_at } = req.body as { start_at: string; end_at: string };
    await lockProfile(client,owner);
    try {
      // DC-002's exclusion constraint arbitrates even concurrent inserts.
      const { rows } = await client.query(`
        INSERT INTO availability(owner_id,start_at,end_at) VALUES ($1,$2,$3)
        RETURNING ${intervalFields}`, [owner,start_at,end_at]);
      await advanceSchedule(client,owner);
      return rows[0];
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === '23P01') throw conflict();
      throw error;
    }
  });

  route(app,db,'DELETE','/availability/:id','deleteAvailability',204,async (client,owner,req) => {
    const { id } = req.params as { id: string };
    const { expected_version } = req.query as { expected_version: number };
    await lockProfile(client,owner);
    const { rows } = await client.query(`
      SELECT w.version, EXISTS (
        SELECT 1 FROM schedule_blocks b WHERE b.owner_id=w.owner_id
          AND b.start_at < w.end_at AND b.end_at > w.start_at
      ) AS occupied FROM availability w WHERE w.owner_id=$1 AND w.id=$2 FOR UPDATE`, [owner,id]);
    if (!rows[0]) throw missing();
    checkVersion(rows[0].version,expected_version);
    if (rows[0].occupied) throw conflict();
    await client.query('DELETE FROM availability WHERE owner_id=$1 AND id=$2', [owner,id]);
    await advanceSchedule(client,owner);
  });
}

export async function rangeContext(client: Client, owner: string) {
  const { rows } = await client.query<{ timezone: string }>(
    'SELECT timezone FROM user_profiles WHERE owner_id=$1 FOR SHARE', [owner]);
  return rows[0] ?? { timezone: 'UTC' };
}
