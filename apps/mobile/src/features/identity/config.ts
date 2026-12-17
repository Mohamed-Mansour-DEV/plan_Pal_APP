/**
 * Runtime identity configuration (DC-036).
 *
 * app.config.ts copies the owner's PLAN_PAL_* values into `extra.identity`.
 * The rules match the API's identityConfig(): HTTPS only, except loopback
 * hosts for local development, and no credentials, query or fragment.
 */
export type IdentityConfig = Readonly<{
  supabaseUrl: string;
  supabaseKey: string;
  apiUrl: string;
  /** Verified universal/app link host for recovery and confirmation, or null when the owner has not set one. */
  linkDomain: string | null;
}>;

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

function origin(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.includes(url.hostname))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Returns null unless every required value is present and valid. Never echoes values. */
export function readIdentityConfig(extra: unknown): IdentityConfig | null {
  const identity = (extra as { identity?: Record<string, unknown> } | null | undefined)?.identity;
  if (!identity || typeof identity !== 'object') return null;
  const supabaseUrl = origin(identity.supabaseUrl);
  const apiUrl = origin(identity.apiUrl);
  const supabaseKey = typeof identity.supabaseKey === 'string' ? identity.supabaseKey.trim() : '';
  const domain = typeof identity.linkDomain === 'string' ? identity.linkDomain.trim().toLowerCase() : '';
  if (!supabaseUrl || !apiUrl || !supabaseKey) return null;
  return Object.freeze({ supabaseUrl, supabaseKey, apiUrl, linkDomain: HOST.test(domain) ? domain : null });
}

/** Email links open the app through the verified domain; custom schemes are never used for tokens. */
export function authRedirect(config: IdentityConfig, purpose: 'recovery' | 'confirm'): string | null {
  // Same paths as the web companion, so a phone without the app falls back to the web flow.
  return config.linkDomain ? `https://${config.linkDomain}${purpose === 'recovery' ? '/auth/recovery' : '/sign-in'}` : null;
}

/** Paths the native app claims on the verified domain. Kept in step with app.config.ts. */
export const LINK_PATHS = ['/auth/recovery', '/sign-in'] as const;

/** Same rule as the web companion's new-password fields (DC-003). */
export const MIN_NEW_PASSWORD = 12;
