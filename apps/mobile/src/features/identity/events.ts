import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

type Listener = (session: Session | null, recovering: boolean) => void;

/**
 * Same rules as the web companion's AuthEvents (DC-003). Subscribe to the SDK
 * before React mounts so a recovery exchange finished during cold launch is
 * not missed. After sign-out, late SDK events cannot bring a session back
 * until the person starts a new sign-in.
 */
export class AuthEvents {
  #session: Session | null = null;
  #recovering = false;
  #locked = false;
  readonly #listeners = new Set<Listener>();

  get session() {
    return this.#session;
  }

  accept(event: AuthChangeEvent, session: Session | null) {
    if (this.#locked && session) return;
    this.#session = session;
    if (event === 'PASSWORD_RECOVERY') this.#recovering = true;
    if (!session || event === 'SIGNED_IN') this.#recovering = false;
    for (const listener of this.#listeners) listener(this.#session, this.#recovering);
  }

  allowSignIn() {
    this.#locked = false;
  }

  signOut() {
    this.#locked = true;
    this.accept('SIGNED_OUT', null);
  }

  subscribe(listener: Listener) {
    this.#listeners.add(listener);
    listener(this.#session, this.#recovering);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
