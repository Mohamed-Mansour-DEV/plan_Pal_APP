import { ConfigurationError } from '../../config.js';

/**
 * DC-040: the identity provider operations erasure needs. Only the server holds
 * the credential behind this interface, and only erasure code calls it. Request
 * authentication keeps using the publishable key (DC-003).
 */
export interface AccountAdmin {
  /** Owner ID of a confirmed account with this email, or null. */
  findAccountByEmail(email: string): Promise<string | null>;
  /** Email of the account, or null when it no longer exists. */
  accountEmail(ownerId: string): Promise<string | null>;
  /** Deletes the account and, with it, every session and refresh token. Already deleted is success. */
  deleteAccount(ownerId: string): Promise<void>;
  accountExists(ownerId: string): Promise<boolean>;
}

export type DeletionEmail = Readonly<{ to: string; subject: string; text: string }>;
/** Sends one transactional email through the owner's provider. */
export interface DeletionMailer { send(message: DeletionEmail): Promise<void> }

export class AccountProviderError extends Error {
  constructor() { super('Account provider is unavailable.'); }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const loopback = ['127.0.0.1', 'localhost', '[::1]'];

function trustedUrl(value: string | undefined, originOnly: boolean) {
  const url = new URL(value ?? '');
  if (url.username || url.password || url.search || url.hash) throw new Error();
  if (originOnly && url.pathname !== '/') throw new Error();
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.includes(url.hostname))) throw new Error();
  return originOnly ? url.origin : url.href;
}

export type AccountErasureConfig = Readonly<{
  admin?: { url: string; secret: string };
  mail?: { url: string; token: string; from: string };
  publicOrigin?: string;
}>;

/**
 * Reads owner-supplied settings. Every value is optional; a partly configured
 * group is an error. Errors name variables only, never their values.
 */
export function accountErasureConfig(env: NodeJS.ProcessEnv): AccountErasureConfig {
  const result: { admin?: { url: string; secret: string }; mail?: { url: string; token: string; from: string }; publicOrigin?: string } = {};
  const secret = env.SUPABASE_SECRET_KEY?.trim();
  if (secret) {
    try { result.admin = { url: trustedUrl(env.SUPABASE_URL, true), secret }; }
    catch { throw new ConfigurationError(['SUPABASE_URL', 'SUPABASE_SECRET_KEY']); }
  }
  const mail = [env.DELETION_MAIL_URL, env.DELETION_MAIL_TOKEN, env.DELETION_MAIL_FROM].map(value => value?.trim());
  if (mail.some(Boolean)) {
    try {
      if (!mail[1] || !mail[2] || !/^[^\s@<>]+@[^\s@<>]+$/.test(mail[2])) throw new Error();
      result.mail = { url: trustedUrl(mail[0], false), token: mail[1], from: mail[2] };
    } catch { throw new ConfigurationError(['DELETION_MAIL_URL', 'DELETION_MAIL_TOKEN', 'DELETION_MAIL_FROM']); }
  }
  if (env.PUBLIC_WEB_ORIGIN?.trim()) {
    try { result.publicOrigin = trustedUrl(env.PUBLIC_WEB_ORIGIN.trim(), true); }
    catch { throw new ConfigurationError(['PUBLIC_WEB_ORIGIN']); }
  }
  return Object.freeze(result);
}

async function call(url: string, init: RequestInit) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(5000), redirect: 'error' }); }
  catch { throw new AccountProviderError(); }
}

/**
 * Supabase Auth admin API plus one owner-applied lookup function
 * (infra/supabase/dc040-account-lookup.sql). Uses the project's secret key.
 */
export class SupabaseAccountAdmin implements AccountAdmin {
  constructor(private readonly config: { url: string; secret: string }) {}
  #headers(json = false): Record<string, string> {
    return { apikey: this.config.secret, Authorization: `Bearer ${this.config.secret}`, ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }
  #user(ownerId: string) {
    if (!uuid.test(ownerId)) throw new AccountProviderError();
    return `${this.config.url}/auth/v1/admin/users/${ownerId.toLowerCase()}`;
  }
  async findAccountByEmail(email: string) {
    const response = await call(`${this.config.url}/rest/v1/rpc/planpal_account_id_for_email`, {
      method: 'POST', headers: this.#headers(true), body: JSON.stringify({ p_email: email }),
    });
    if (!response.ok) throw new AccountProviderError();
    const id: unknown = await response.json().catch(() => { throw new AccountProviderError(); });
    if (id === null) return null;
    if (typeof id !== 'string' || !uuid.test(id)) throw new AccountProviderError();
    return id.toLowerCase();
  }
  async accountEmail(ownerId: string) {
    const response = await call(this.#user(ownerId), { headers: this.#headers() });
    if (response.status === 404) return null;
    if (!response.ok) throw new AccountProviderError();
    const user = await response.json().catch(() => ({})) as { id?: unknown; email?: unknown };
    if (typeof user.id !== 'string' || user.id.toLowerCase() !== ownerId.toLowerCase()) throw new AccountProviderError();
    return typeof user.email === 'string' && user.email ? user.email : null;
  }
  async deleteAccount(ownerId: string) {
    const response = await call(this.#user(ownerId), { method: 'DELETE', headers: this.#headers() });
    if (response.status !== 200 && response.status !== 204 && response.status !== 404) throw new AccountProviderError();
  }
  async accountExists(ownerId: string) {
    const response = await call(this.#user(ownerId), { headers: this.#headers() });
    if (response.status === 404) return false;
    if (response.ok) return true;
    throw new AccountProviderError();
  }
}

/**
 * Generic HTTPS mail relay: POST {from,to,subject,text} with a bearer token.
 * The owner chooses the provider and points DELETION_MAIL_URL at it.
 */
export class HttpDeletionMailer implements DeletionMailer {
  constructor(private readonly config: { url: string; token: string; from: string }) {}
  async send(message: DeletionEmail) {
    const response = await call(this.config.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.config.from, ...message }),
    });
    if (!response.ok) throw new AccountProviderError();
  }
}
