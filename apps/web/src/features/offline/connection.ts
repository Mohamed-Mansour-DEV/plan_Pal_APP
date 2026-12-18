import { useSyncExternalStore } from 'react';

/** `answeredAt` is when the server last answered: nothing on screen can be newer than that. */
export type ConnectionState = Readonly<{ online: boolean; answeredAt: number | null; reconnects: number }>;

export const PROBE_INTERVAL_MS = 10_000;

/**
 * Connection state of the web companion (DC-039). It follows real requests: an answer means online,
 * a request without an answer means offline. The browser's own events only add a hint, because a
 * device can have a network and still not reach the server.
 */
export class ConnectionMonitor {
  #state: ConnectionState = { online: true, answeredAt: null, reconnects: 0 };
  #probe: (() => Promise<unknown>) | null = null;
  #answers = 0;
  #confirming = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #listeners = new Set<() => void>();

  get state() { return this.#state; }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };

  answered(now = Date.now()) {
    this.#answers++;
    const { online, reconnects } = this.#state;
    this.#state = { online: true, answeredAt: now, reconnects: online ? reconnects : reconnects + 1 };
    // Only a change of connection is worth a render, not every answer.
    if (!online) this.#publish();
  }

  /**
   * A request ended without an answer. One request can fail alone (a blocked address, a dropped
   * response), so the check decides: without this, a single broken address would switch the app
   * between offline and online and reload everything forever.
   */
  failed() {
    if (!this.#state.online || this.#confirming) return;
    if (!this.#probe) return this.lost();
    this.#confirming = true;
    const before = this.#answers;
    void this.check().then(() => {
      this.#confirming = false;
      if (this.#answers === before) this.lost();
    });
  }

  /** The connection is known to be gone. */
  lost() {
    if (!this.#state.online) return;
    this.#state = { ...this.#state, online: false };
    this.#publish();
  }

  /** Any cheap API request; its outcome reaches this monitor through AccountSession. */
  setProbe(probe: (() => Promise<unknown>) | null) { this.#probe = probe; this.#schedule(); }

  async check() { await this.#probe?.().catch(() => undefined); }

  #publish() {
    this.#schedule();
    for (const listener of [...this.#listeners]) listener();
  }

  #schedule() {
    const wanted = !this.#state.online && this.#probe !== null;
    if (wanted && !this.#timer) this.#timer = setInterval(() => void this.check(), PROBE_INTERVAL_MS);
    if (!wanted && this.#timer) { clearInterval(this.#timer); this.#timer = null; }
  }
}

export const connection = new ConnectionMonitor();

export function useConnection() {
  return useSyncExternalStore(connection.subscribe, () => connection.state);
}
