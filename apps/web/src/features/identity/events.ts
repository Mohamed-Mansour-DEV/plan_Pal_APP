import type { AuthChangeEvent, Session } from '@supabase/supabase-js';

type Listener = (session: Session | null, recovering: boolean) => void;
// Subscribe to the SDK immediately, before React mounts: redirect processing
// may finish before a component's effect can observe PASSWORD_RECOVERY.
export class AuthEvents {
  #session: Session | null = null;
  #recovering = false;
  #locked = false;
  readonly #listeners = new Set<Listener>();
  accept(event: AuthChangeEvent, session: Session | null) {
    if (this.#locked && session) return;
    this.#session = session;
    if (event === 'PASSWORD_RECOVERY') this.#recovering = true;
    if (!session || event === 'SIGNED_IN') this.#recovering = false;
    for (const listener of this.#listeners) listener(this.#session, this.#recovering);
  }
  allowSignIn() { this.#locked = false; }
  signOut() { this.#locked = true; this.accept('SIGNED_OUT', null); }
  subscribe(listener: Listener) {
    this.#listeners.add(listener);
    listener(this.#session, this.#recovering);
    return () => { this.#listeners.delete(listener); };
  }
}
