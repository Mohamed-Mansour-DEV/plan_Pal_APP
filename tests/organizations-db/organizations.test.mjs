// DC-069 acceptance through the real HTTP routes on PostgreSQL, with two API replicas:
//  - cross-tenant id substitution fails
//  - expired, replayed and revoked invitations fail
//  - concurrent acceptance of the last seat activates at most one member
//  - the last owner cannot leave without a transfer
//  - the role matrix holds, and administration never reaches task content
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountErasure } from '../../apps/api/src/modules/account/erasure.ts';
import { IdentityError } from '../../apps/api/src/modules/identity/auth.ts';
import { purgeExpired } from '../../apps/api/src/data/retention.ts';
import { call, createEnv, person } from './helpers.mjs';

let env, app, app2;
beforeAll(async () => { env = await createEnv(); [app, app2] = env.apps; }, 180000);
afterAll(async () => { await env?.drop(); });

async function makeOrg(owner, name = 'Team') {
  const r = await call(app, owner, 'POST', '/organizations', { name });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function invite(actor, org, role = 'member', via = app) {
  const r = await call(via, actor, 'POST', `/organizations/${org.id}/invitations`, { role });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function join(org, owner, role = 'member', userId = person()) {
  const inv = await invite(owner, org, role);
  const r = await call(app, userId, 'POST', '/organization-invitations/accept', { token: inv.token });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return userId;
}

describe('creation and reads', () => {
  it('creates an organization with the caller as sole owner and five seats', async () => {
    const owner = person();
    const org = await makeOrg(owner);
    expect(org).toMatchObject({ role: 'owner', seat_limit: 5, seats_used: 1 });
    expect((await call(app, owner, 'GET', '/organizations')).body.items.map((o) => o.id)).toEqual([org.id]);
    expect((await call(app, owner, 'GET', `/organizations/${org.id}/members`)).body.items).toHaveLength(1);
  });
  it('caps owned organizations and rejects bad names', async () => {
    const owner = person();
    for (let i = 0; i < 5; i += 1) await makeOrg(owner, 'Org ' + i);
    expect((await call(app, owner, 'POST', '/organizations', { name: 'Sixth' })).status).toBe(422);
    expect((await call(app, person(), 'POST', '/organizations', { name: '  ' })).status).toBe(422);
  });
});

describe('tenant isolation: ids from another organization never work', () => {
  it('answers 404 for every organization-scoped route when the caller is not a member', async () => {
    const a = person(), b = person();
    const orgA = await makeOrg(a, 'A'); const orgB = await makeOrg(b, 'B');
    const memberOfB = await join(orgB, b); const invB = (await invite(b, orgB)).invitation;
    const base = `/organizations/${orgB.id}`;
    const attempts = [
      ['GET', base], ['GET', base + '/members'], ['GET', base + '/invitations'],
      ['PATCH', `${base}/members/${memberOfB}`, { role: 'admin' }], ['DELETE', `${base}/members/${memberOfB}`],
      ['POST', base + '/invitations', { role: 'member' }], ['DELETE', `${base}/invitations/${invB.id}`],
      ['POST', base + '/ownership-transfer', { new_owner_id: a }], ['PATCH', base + '/seats', { seat_limit: 50 }],
    ];
    for (const [method, url, payload] of attempts) {
      const r = await call(app, a, method, url, payload);
      expect(r.status, method + ' ' + url).toBe(404);
    }
    expect((await call(app, b, 'GET', base + '/members')).body.items).toHaveLength(2);
    expect(orgA.id).not.toBe(orgB.id);
  });
  it('does not let an owner of A act on B\'s member or invitation by pairing them with A\'s own organization id', async () => {
    const a = person(), b = person();
    const orgA = await makeOrg(a, 'A'); const orgB = await makeOrg(b, 'B');
    const memberOfB = await join(orgB, b); const invB = (await invite(b, orgB)).invitation;
    expect((await call(app, a, 'PATCH', `/organizations/${orgA.id}/members/${memberOfB}`, { role: 'admin' })).status).toBe(404);
    expect((await call(app, a, 'DELETE', `/organizations/${orgA.id}/members/${memberOfB}`)).status).toBe(404);
    expect((await call(app, a, 'DELETE', `/organizations/${orgA.id}/invitations/${invB.id}`)).status).toBe(404);
    expect((await call(app, a, 'POST', `/organizations/${orgA.id}/ownership-transfer`, { new_owner_id: memberOfB })).status).toBe(404);
    const stillThere = await env.sql("SELECT state FROM organization_invitations WHERE id = $1", [invB.id]);
    expect(stillThere[0].state).toBe('pending');
    expect(await env.sql('SELECT 1 FROM organization_members WHERE org_id = $1 AND user_id = $2', [orgB.id, memberOfB])).toHaveLength(1);
  });
  it('answers a made-up organization exactly like another tenant\'s', async () => {
    const a = person(); const orgB = await makeOrg(person(), 'B');
    const foreign = await call(app, a, 'GET', `/organizations/${orgB.id}`);
    const fake = await call(app, a, 'GET', `/organizations/${randomUUID()}`);
    expect(foreign.status).toBe(fake.status);
    expect({ ...foreign.body.error, requestId: 0 }).toEqual({ ...fake.body.error, requestId: 0 });
  });
  it('lists only the caller\'s own organizations', async () => {
    const a = person(), b = person();
    await makeOrg(a, 'A'); await makeOrg(b, 'B');
    expect((await call(app, a, 'GET', '/organizations')).body.items).toHaveLength(1);
  });
});

describe('invitations', () => {
  it('returns the token once, stores only its hash, and never lists it', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { invitation, token } = await invite(owner, org, 'admin');
    expect(token.length).toBeGreaterThanOrEqual(40);
    const rows = await env.sql('SELECT token_hash FROM organization_invitations WHERE id = $1', [invitation.id]);
    expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].token_hash).not.toBe(token);
    const listed = await call(app, owner, 'GET', `/organizations/${org.id}/invitations`);
    expect(JSON.stringify(listed.body)).not.toContain(token);
    expect(listed.body.items.map((i) => i.id)).toEqual([invitation.id]);
  });
  it('fails an expired invitation exactly like an unknown one', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { invitation, token } = await invite(owner, org);
    await env.sql("UPDATE organization_invitations SET created_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE id = $1", [invitation.id]);
    const expired = await call(app, person(), 'POST', '/organization-invitations/accept', { token });
    const unknown = await call(app, person(), 'POST', '/organization-invitations/accept', { token: 'x'.repeat(43) });
    expect(expired.status).toBe(404);
    expect(expired.status).toBe(unknown.status);
    expect({ ...expired.body.error, requestId: 0 }).toEqual({ ...unknown.body.error, requestId: 0 });
    expect((await call(app, owner, 'GET', `/organizations/${org.id}/invitations`)).body.items).toHaveLength(0);
    expect(await env.sql('SELECT 1 FROM organization_members WHERE org_id = $1', [org.id])).toHaveLength(1);
  });
  it('fails a replayed invitation, including by the same person and from the other replica', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { token } = await invite(owner, org);
    const first = person();
    expect((await call(app, first, 'POST', '/organization-invitations/accept', { token })).status).toBe(200);
    expect((await call(app2, person(), 'POST', '/organization-invitations/accept', { token })).status).toBe(404);
    expect((await call(app, first, 'POST', '/organization-invitations/accept', { token })).status).toBe(404);
    expect(await env.sql('SELECT 1 FROM organization_members WHERE org_id = $1', [org.id])).toHaveLength(2);
  });
  it('fails a revoked invitation and refuses to revoke twice', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { invitation, token } = await invite(owner, org);
    expect((await call(app, owner, 'DELETE', `/organizations/${org.id}/invitations/${invitation.id}`)).status).toBe(204);
    expect((await call(app, owner, 'DELETE', `/organizations/${org.id}/invitations/${invitation.id}`)).status).toBe(404);
    expect((await call(app, person(), 'POST', '/organization-invitations/accept', { token })).status).toBe(404);
  });
  it('tells an existing member apart without consuming the invitation', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { invitation, token } = await invite(owner, org);
    const r = await call(app, owner, 'POST', '/organization-invitations/accept', { token });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('ALREADY_MEMBER');
    expect((await env.sql('SELECT state FROM organization_invitations WHERE id = $1', [invitation.id]))[0].state).toBe('pending');
  });
  it('grants the invited role and never owner', async () => {
    const owner = person(); const org = await makeOrg(owner);
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/invitations`, { role: 'owner' })).status).toBe(422);
    const billing = await join(org, owner, 'billing');
    expect((await call(app, owner, 'GET', `/organizations/${org.id}/members`)).body.items.find((m) => m.user_id === billing).role).toBe('billing');
  });
});

describe('seats', () => {
  it('refuses acceptance when full and keeps the invitation usable', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 2 });
    await join(org, owner);
    const { invitation, token } = await invite(owner, org);
    const late = await call(app, person(), 'POST', '/organization-invitations/accept', { token });
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('SEAT_LIMIT_REACHED');
    expect((await env.sql('SELECT state FROM organization_invitations WHERE id = $1', [invitation.id]))[0].state).toBe('pending');
    await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 3 });
    expect((await call(app, person(), 'POST', '/organization-invitations/accept', { token })).status).toBe(200);
  });
  it('activates at most one member when several people accept the last seat at once, across two replicas', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 2 });
    for (let round = 0; round < 5; round += 1) {
      const tokens = [];
      for (let i = 0; i < 8; i += 1) tokens.push((await invite(owner, org)).token);
      const results = await Promise.all(tokens.map((token, i) => call(i % 2 ? app2 : app, person(), 'POST', '/organization-invitations/accept', { token })));
      const ok = results.filter((r) => r.status === 200).length;
      expect(ok, JSON.stringify(results.map((r) => r.status))).toBeLessThanOrEqual(1);
      expect(results.every((r) => r.status === 200 || (r.status === 409 && r.body.error.code === 'SEAT_LIMIT_REACHED'))).toBe(true);
      const count = (await env.sql('SELECT count(*)::int AS n FROM organization_members WHERE org_id = $1', [org.id]))[0].n;
      expect(count).toBeLessThanOrEqual(2);
      // The losers' invitations stay pending, never half-accepted.
      expect((await env.sql("SELECT count(*)::int AS n FROM organization_invitations WHERE org_id = $1 AND state = 'accepted'", [org.id]))[0].n).toBe(count - 1);
      await env.sql("DELETE FROM organization_members WHERE org_id = $1 AND role = 'member'", [org.id]);
      await env.sql("DELETE FROM organization_invitations WHERE org_id = $1", [org.id]);
    }
  });
  it('lets only one of two simultaneous uses of the same token win', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { token } = await invite(owner, org);
    const results = await Promise.all([0, 1, 2, 3].map((i) => call(i % 2 ? app2 : app, person(), 'POST', '/organization-invitations/accept', { token })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 404)).toHaveLength(3);
  });
  it('cannot shrink below the members already seated, and bounds the limit', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await join(org, owner); await join(org, owner);
    const r = await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 2 });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect((await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 101 })).status).toBe(422);
    expect((await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 3 })).body.seat_limit).toBe(3);
  });
});

describe('seat limit below the seated people', () => {
  it('answers 422 with its own message, while a join into a full organization stays 409 SEAT_LIMIT_REACHED', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await join(org, owner); await join(org, owner); await join(org, owner); // 4 members
    const low = await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 2 });
    expect(low.status).toBe(422);
    expect(low.body.error.code).toBe('VALIDATION_ERROR');
    expect(low.body.error.message).toBe('The seat limit cannot be lower than the people already seated.');
    expect((await env.sql('SELECT seat_limit FROM organizations WHERE id = $1', [org.id]))[0].seat_limit).toBe(5);
    expect((await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 4 })).status).toBe(200);
    const { token } = await invite(owner, org);
    const full = await call(app, person(), 'POST', '/organization-invitations/accept', { token });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe('SEAT_LIMIT_REACHED');
    expect(full.body.error.message).toBe('The organization has no free seat.');
  });
});

describe('last owner', () => {
  it('cannot leave, be removed or be demoted until ownership is transferred', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin');
    for (const r of [
      await call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`),
      await call(app, owner, 'PATCH', `/organizations/${org.id}/members/${owner}`, { role: 'admin' }),
    ]) { expect(r.status).toBe(409); expect(r.body.error.code).toBe('LAST_OWNER_REQUIRED'); }
    // an admin cannot remove an owner either
    expect((await call(app, admin, 'DELETE', `/organizations/${org.id}/members/${owner}`)).status).toBe(403);
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: admin })).status).toBe(200);
    expect((await call(app, owner, 'GET', `/organizations/${org.id}`)).body.role).toBe('admin');
    expect((await call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`)).status).toBe(204);
    expect((await call(app, admin, 'GET', `/organizations/${org.id}`)).body.role).toBe('owner');
  });
  it('keeps one owner when two owners leave at the same moment', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const second = await join(org, owner, 'member');
    await join(org, owner, 'member'); // someone stays, so neither owner is the last person (who may leave and close it)
    await call(app, owner, 'PATCH', `/organizations/${org.id}/members/${second}`, { role: 'owner' });
    const results = await Promise.all([call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`), call(app2, second, 'DELETE', `/organizations/${org.id}/members/${second}`)]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await env.sql("SELECT count(*)::int AS n FROM organization_members WHERE org_id = $1 AND role = 'owner'", [org.id]))[0].n).toBe(1);
  });
  it('cannot transfer to a non-member or to yourself', async () => {
    const owner = person(); const org = await makeOrg(owner);
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: person() })).status).toBe(404);
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: owner })).status).toBe(422);
  });
  it('promotes a successor when the last owner\'s account is erased, and removes an organization nobody is left in', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin'); await join(org, owner, 'member');
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [owner]);
    expect((await call(app, admin, 'GET', `/organizations/${org.id}`)).body.role).toBe('owner');
    const solo = person(); const soloOrg = await makeOrg(solo);
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [solo]);
    expect(await env.sql('SELECT 1 FROM organizations WHERE id = $1', [soloOrg.id])).toHaveLength(0);
  });
});

describe('the last person in an organization', () => {
  it('may leave as its owner, which deletes the organization and its invitations', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await invite(owner, org);
    const r = await call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`);
    expect(r.status).toBe(204);
    expect((await call(app, owner, 'GET', `/organizations/${org.id}`)).status).toBe(404);
    expect(await env.sql('SELECT 1 FROM organizations WHERE id = $1', [org.id])).toHaveLength(0);
    expect(await env.sql('SELECT 1 FROM organization_invitations WHERE org_id = $1', [org.id])).toHaveLength(0);
  });
  it('frees a place under the ownership cap', async () => {
    const owner = person();
    const orgs = []; for (let i = 0; i < 5; i += 1) orgs.push(await makeOrg(owner, 'Mine ' + i));
    expect((await call(app, owner, 'POST', '/organizations', { name: 'Sixth' })).status).toBe(422);
    expect((await call(app, owner, 'DELETE', `/organizations/${orgs[0].id}/members/${owner}`)).status).toBe(204);
    expect((await call(app2, owner, 'POST', '/organizations', { name: 'Sixth' })).status).toBe(201); // other replica: the create throttle is 6 a minute
  });
  it('still cannot leave as the last owner while anyone else remains', async () => {
    const owner = person(); const org = await makeOrg(owner);
    await join(org, owner, 'member');
    const r = await call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`);
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('LAST_OWNER_REQUIRED');
  });
  it('either keeps the organization for a join in flight or refuses the join, never both', async () => {
    for (let round = 0; round < 5; round += 1) {
      const owner = person(); const org = await makeOrg(owner);
      const { token } = await invite(owner, org);
      const joiner = person();
      const [left, joined] = await Promise.all([
        call(app, owner, 'DELETE', `/organizations/${org.id}/members/${owner}`),
        call(app2, joiner, 'POST', '/organization-invitations/accept', { token }),
      ]);
      const exists = (await env.sql('SELECT 1 FROM organizations WHERE id = $1', [org.id])).length === 1;
      if (left.status === 204) { expect(joined.status).toBe(404); expect(exists).toBe(false); }
      else { expect(left.status).toBe(409); expect(joined.status).toBe(200); expect(exists).toBe(true); }
    }
  });
});

describe('invitations follow their creator', () => {
  const pending = async (org) => (await env.sql("SELECT id, role, created_by FROM organization_invitations WHERE org_id = $1 AND state = 'pending' ORDER BY role", [org.id]));
  it('shows who created each pending invitation', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin');
    await invite(admin, org, 'member');
    const list = await call(app, owner, 'GET', `/organizations/${org.id}/invitations`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((item) => item.created_by)).toEqual([admin]);
  });
  it('revokes a removed admin\'s invitations, so a kept token cannot bring them back', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin');
    const kept = await invite(admin, org, 'member');
    await invite(admin, org, 'billing');
    const ownersOwn = await invite(owner, org, 'member');
    expect((await call(app, owner, 'DELETE', `/organizations/${org.id}/members/${admin}`)).status).toBe(204);
    expect((await pending(org)).map((row) => row.id)).toEqual([ownersOwn.invitation.id]);
    expect((await call(app, admin, 'POST', '/organization-invitations/accept', { token: kept.token })).status).toBe(404);
  });
  it('revokes the invitations of someone who leaves, or is demoted to a role that cannot invite', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const leaver = await join(org, owner, 'admin'); const demoted = await join(org, owner, 'admin');
    await invite(leaver, org, 'member'); await invite(demoted, org, 'member');
    expect((await call(app, leaver, 'DELETE', `/organizations/${org.id}/members/${leaver}`)).status).toBe(204);
    expect((await call(app, owner, 'PATCH', `/organizations/${org.id}/members/${demoted}`, { role: 'member' })).status).toBe(200);
    expect(await pending(org)).toEqual([]);
  });
  it('on transfer, revokes only the admin invitations the former owner can no longer create', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const heir = await join(org, owner, 'admin');
    await invite(owner, org, 'admin'); const member = await invite(owner, org, 'member');
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: heir })).status).toBe(200);
    expect((await pending(org)).map((row) => row.id)).toEqual([member.invitation.id]);
  });
  it('leaves invitations alone on promotion', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin');
    await invite(admin, org, 'member');
    expect((await call(app, owner, 'PATCH', `/organizations/${org.id}/members/${admin}`, { role: 'owner' })).status).toBe(200);
    expect(await pending(org)).toHaveLength(1);
  });
});

describe('succession and the ownership cap', () => {
  async function ownerOfFive() {
    const heavy = person();
    for (let i = 0; i < 5; i += 1) await makeOrg(heavy, 'Heavy ' + i);
    return heavy;
  }
  it('passes over an heir who already owns five organizations when someone else is left', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const heavy = await ownerOfFive();
    await join(org, owner, 'admin', heavy);
    const member = await join(org, owner, 'member');
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [owner]);
    const roles = Object.fromEntries((await env.sql('SELECT user_id, role FROM organization_members WHERE org_id = $1', [org.id])).map((row) => [row.user_id, row.role]));
    expect(roles).toEqual({ [heavy]: 'admin', [member]: 'owner' });
  });
  it('still promotes that heir when nobody else is left, so the organization keeps an owner', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const heavy = await ownerOfFive();
    await join(org, owner, 'admin', heavy);
    await env.sql('DELETE FROM user_profiles WHERE owner_id = $1', [owner]);
    expect((await env.sql('SELECT role FROM organization_members WHERE org_id = $1 AND user_id = $2', [org.id, heavy]))[0].role).toBe('owner');
  });
});

describe('owned-organization cap holds for transfer and promotion too', () => {
  async function ownerOfFive() {
    const heavy = person();
    for (let i = 0; i < 5; i += 1) await makeOrg(heavy, 'Heavy ' + i);
    return heavy;
  }
  it('refuses a transfer to a person who already owns five organizations', async () => {
    const heavy = await ownerOfFive();
    const owner = person(); const org = await makeOrg(owner);
    await join(org, owner, 'admin', heavy);
    const r = await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: heavy });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect((await call(app, owner, 'GET', `/organizations/${org.id}`)).body.role).toBe('owner');
    expect((await env.sql("SELECT count(*)::int AS n FROM organization_members WHERE user_id = $1 AND role = 'owner'", [heavy]))[0].n).toBe(5);
  });
  it('refuses promoting such a person to owner, and still allows a transfer under the cap', async () => {
    const heavy = await ownerOfFive();
    const owner = person(); const org = await makeOrg(owner);
    await join(org, owner, 'member', heavy);
    const r = await call(app, owner, 'PATCH', `/organizations/${org.id}/members/${heavy}`, { role: 'owner' });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('VALIDATION_ERROR');
    const light = await join(org, owner, 'admin');
    expect((await call(app, owner, 'POST', `/organizations/${org.id}/ownership-transfer`, { new_owner_id: light })).status).toBe(200);
  });
});

describe('account erasure through the real AccountErasure service', () => {
  const erasureFor = () => {
    const revoked = new Set();
    return new AccountErasure({
      database: env.replicas[0],
      sessions: {
        async verifyReauthentication(token) { return { ownerId: token.split(':')[0], sessionId: 's' }; },
        async verify(token) { if (revoked.has(token.split(':')[0])) throw new IdentityError(); return { ownerId: token.split(':')[0], sessionId: 's' }; },
        async revokeAllSessions(token) { revoked.add(token.split(':')[0]); },
      },
      admin: { async deleteAccount() {}, async accountExists() { return false; }, async accountEmail() { return null; }, async findAccountByEmail() { return null; } },
    });
  };
  const erase = async (service, user) => {
    const receipt = await service.requestInApp({ ownerId: user, sessionId: 's' }, user + ':session', user + ':reauth', randomUUID());
    expect(receipt.state).toBe('completed');
  };
  it('promotes the longest-standing admin when the owner is erased, and removes the organization when its last person is erased', async () => {
    const service = erasureFor();
    const owner = person(); const org = await makeOrg(owner);
    const firstAdmin = await join(org, owner, 'admin'); const secondAdmin = await join(org, owner, 'admin'); const member = await join(org, owner, 'member');
    await erase(service, owner);
    const roles = Object.fromEntries((await env.sql('SELECT user_id, role FROM organization_members WHERE org_id = $1', [org.id])).map((row) => [row.user_id, row.role]));
    expect(roles).toEqual({ [firstAdmin]: 'owner', [secondAdmin]: 'admin', [member]: 'member' });
    await erase(service, member);
    await erase(service, secondAdmin);
    expect(await env.sql('SELECT 1 FROM organizations WHERE id = $1', [org.id])).toHaveLength(1);
    await erase(service, firstAdmin);
    expect(await env.sql('SELECT 1 FROM organizations WHERE id = $1', [org.id])).toHaveLength(0);
    expect(await env.sql('SELECT 1 FROM organization_invitations WHERE org_id = $1', [org.id])).toHaveLength(0);
  });
});

describe('invitation retention', () => {
  it('purges invitations past expiry plus grace in every state and keeps live ones', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const { invitation: live } = await invite(owner, org);
    const old = [];
    for (let i = 0; i < 3; i += 1) old.push((await invite(owner, org)).invitation.id);
    await env.sql("UPDATE organization_invitations SET state = 'revoked' WHERE id = $1", [old[1]]);
    await env.sql("UPDATE organization_invitations SET state = 'accepted', accepted_by = $2, accepted_at = now() WHERE id = $1", [old[2], owner]);
    await env.sql("UPDATE organization_invitations SET created_at = now() - interval '10 days', expires_at = now() - interval '3 days' WHERE id = ANY($1)", [old]);
    const result = await purgeExpired(env.replicas[0], new Date(), { historyHotDays: 180, expiredGraceHours: 24 }, { batchSize: 2, maxBatches: 10, jitterMs: 0 });
    expect(result.organizationInvitations.deleted).toBeGreaterThanOrEqual(3); // the scratch database also holds expired rows from other tests
    expect((await env.sql('SELECT id FROM organization_invitations WHERE org_id = $1', [org.id])).map((row) => row.id)).toEqual([live.id]);
  });
});

describe('permission matrix over HTTP', () => {
  it('lets each role do exactly what the matrix says', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin'); const billing = await join(org, owner, 'billing'); const member = await join(org, owner, 'member');
    await call(app, owner, 'PATCH', `/organizations/${org.id}/seats`, { seat_limit: 20 });
    const o = (id) => `/organizations/${org.id}${id}`;
    const status = async (who, method, url, payload) => (await call(app, who, method, o(url), payload)).status;
    for (const who of [owner, admin, billing, member]) { expect(await status(who, 'GET', '')).toBe(200); expect(await status(who, 'GET', '/members')).toBe(200); }
    expect(await status(member, 'GET', '/invitations')).toBe(403);
    expect(await status(billing, 'GET', '/invitations')).toBe(403);
    expect(await status(member, 'POST', '/invitations', { role: 'member' })).toBe(403);
    expect(await status(billing, 'POST', '/invitations', { role: 'member' })).toBe(403);
    expect(await status(admin, 'POST', '/invitations', { role: 'member' })).toBe(201);
    expect(await status(admin, 'POST', '/invitations', { role: 'admin' })).toBe(403);
    expect(await status(owner, 'POST', '/invitations', { role: 'admin' })).toBe(201);
    expect(await status(member, 'PATCH', '/seats', { seat_limit: 6 })).toBe(403);
    expect(await status(admin, 'PATCH', '/seats', { seat_limit: 6 })).toBe(403);
    expect(await status(billing, 'PATCH', '/seats', { seat_limit: 7 })).toBe(200);
    expect(await status(owner, 'PATCH', '/seats', { seat_limit: 8 })).toBe(200);
    expect(await status(member, 'POST', '/ownership-transfer', { new_owner_id: admin })).toBe(403);
    expect(await status(billing, 'POST', '/ownership-transfer', { new_owner_id: billing })).toBe(403);
    expect(await status(admin, 'POST', '/ownership-transfer', { new_owner_id: admin })).toBe(403);
    expect(await status(member, 'PATCH', `/members/${billing}`, { role: 'member' })).toBe(403);
    expect(await status(member, 'DELETE', `/members/${billing}`)).toBe(403);
    expect(await status(billing, 'DELETE', `/members/${member}`)).toBe(403);
  });
  it('keeps admins below owners and other admins', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin'); const admin2 = await join(org, owner, 'admin'); const member = await join(org, owner, 'member');
    const m = (id) => `/organizations/${org.id}/members/${id}`;
    expect((await call(app, admin, 'PATCH', m(member), { role: 'owner' })).status).toBe(403);
    expect((await call(app, admin, 'PATCH', m(member), { role: 'admin' })).status).toBe(403);
    expect((await call(app, admin, 'PATCH', m(admin2), { role: 'member' })).status).toBe(403);
    expect((await call(app, admin, 'PATCH', m(admin), { role: 'owner' })).status).toBe(403);
    expect((await call(app, admin, 'DELETE', m(admin2))).status).toBe(403);
    expect((await call(app, admin, 'DELETE', m(owner))).status).toBe(403);
    expect((await call(app, admin, 'PATCH', m(member), { role: 'billing' })).status).toBe(200);
    expect((await call(app, admin, 'DELETE', m(member))).status).toBe(204);
    expect((await call(app, owner, 'PATCH', m(admin2), { role: 'member' })).status).toBe(200);
  });
  it('lets any non-last-owner member leave, and a removed member loses access at once', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const member = await join(org, owner, 'member');
    expect((await call(app, member, 'DELETE', `/organizations/${org.id}/members/${member}`)).status).toBe(204);
    expect((await call(app, member, 'GET', `/organizations/${org.id}`)).status).toBe(404);
  });
});

describe('administration never reaches task content', () => {
  it('lets no organization role read or change a member\'s tasks', async () => {
    const owner = person(); const org = await makeOrg(owner);
    const admin = await join(org, owner, 'admin'); const billing = await join(org, owner, 'billing'); const member = await join(org, owner, 'member');
    const task = (await call(app, member, 'POST', '/tasks', { title: 'Private to the member' })).body;
    expect(task.id).toBeTruthy();
    for (const who of [owner, admin, billing]) {
      expect((await call(app, who, 'GET', `/tasks/${task.id}`)).status).toBe(404);
      expect((await call(app, who, 'DELETE', `/tasks/${task.id}?expected_version=1`)).status).toBe(404);
      expect(JSON.stringify((await call(app, who, 'GET', '/tasks')).body)).not.toContain('Private to the member');
    }
    for (const url of [`/organizations/${org.id}`, `/organizations/${org.id}/members`]) {
      expect(JSON.stringify((await call(app, owner, 'GET', url)).body)).not.toContain('Private to the member');
    }
    expect((await call(app, member, 'GET', `/tasks/${task.id}`)).status).toBe(200);
  });
});
