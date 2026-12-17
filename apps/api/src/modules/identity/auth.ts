import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ConfigurationError } from '../../config.js';

export type Identity = Readonly<{ ownerId: string; sessionId: string }>;
export interface IdentityVerifier { verify(token: string): Promise<Identity> }
/**
 * DC-036: account deletion must end every session of the account, on every
 * device. Call with the deleting request's own verified token before erasing
 * data; a failure means sessions may survive, so the caller must not finish.
 */
export interface SessionRevoker { revokeAllSessions(token: string): Promise<void> }
export class IdentityError extends Error {
  constructor(readonly unavailable = false) { super('Identity verification failed.'); }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function identityConfig(env: NodeJS.ProcessEnv) {
  if (!env.SUPABASE_URL && !env.SUPABASE_PUBLISHABLE_KEY) return undefined;
  try {
    const url = new URL(env.SUPABASE_URL ?? '');
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error();
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new Error();
    if (!env.SUPABASE_PUBLISHABLE_KEY?.trim()) throw new Error();
    return { url: url.origin, key: env.SUPABASE_PUBLISHABLE_KEY.trim() };
  } catch { throw new ConfigurationError(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']); }
}

export class SupabaseIdentity implements IdentityVerifier, SessionRevoker {
  readonly #key: JWTVerifyGetKey;
  constructor(private readonly config: { url: string; key: string }) {
    this.#key = createRemoteJWKSet(new URL(`${config.url}/auth/v1/.well-known/jwks.json`), { timeoutDuration: 3000 });
  }
  async verify(token: string): Promise<Identity> {
    let ownerId: string;
    let sessionId: string;
    try {
      const { payload } = await jwtVerify(token, this.#key, {
        issuer: `${this.config.url}/auth/v1`, audience: 'authenticated',
        algorithms: ['ES256', 'RS256'], requiredClaims: ['sub', 'exp', 'iat', 'session_id'],
      });
      if (payload.role !== 'authenticated' || payload.is_anonymous === true ||
          typeof payload.sub !== 'string' || !uuid.test(payload.sub) ||
          typeof payload.session_id !== 'string' || !uuid.test(payload.session_id)) throw new IdentityError();
      ownerId = payload.sub;
      sessionId = payload.session_id;
    } catch { throw new IdentityError(); }
    try {
      // getUser alone does not invalidate a still-unexpired JWT after logout.
      // The RPC checks the JWT's session_id against auth.sessions on every request.
      const headers = { apikey: this.config.key, Authorization: `Bearer ${token}` };
      const userResponse = await fetch(`${this.config.url}/auth/v1/user`, { headers, signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (userResponse.status === 401 || userResponse.status === 403) throw new IdentityError();
      if (!userResponse.ok) throw new IdentityError(true);
      const user = await userResponse.json() as { id?: string; email_confirmed_at?: string; is_anonymous?: boolean; banned_until?: string };
      if (user.id !== ownerId || !user.email_confirmed_at || user.is_anonymous === true || (user.banned_until && Date.parse(user.banned_until) > Date.now())) throw new IdentityError();
      const active = await fetch(`${this.config.url}/rest/v1/rpc/planpal_session_active`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}',
        signal: AbortSignal.timeout(3000), redirect: 'error',
      });
      if (active.status === 401 || active.status === 403) throw new IdentityError();
      if (!active.ok) throw new IdentityError(true);
      if (await active.json() !== true) throw new IdentityError();
      return Object.freeze({ ownerId, sessionId });
    } catch (error) { throw error instanceof IdentityError ? error : new IdentityError(true); }
  }
  async revokeAllSessions(token: string): Promise<void> {
    // Supabase's global sign-out deletes every auth.sessions row of the token's
    // user. planpal_session_active() then rejects all their unexpired JWTs, so
    // other phones and browsers get 401 on their next API call and clear local data.
    let response: Response;
    try {
      response = await fetch(`${this.config.url}/auth/v1/logout?scope=global`, {
        method: 'POST', headers: { apikey: this.config.key, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(3000), redirect: 'error',
      });
    } catch { throw new IdentityError(true); }
    // 401/403/404 mean this token's session is already gone, which does not
    // prove the account's other sessions are: fail closed like any outage.
    if (response.status !== 204 && response.status !== 200) throw new IdentityError(response.status !== 401 && response.status !== 403 && response.status !== 404);
  }
}
