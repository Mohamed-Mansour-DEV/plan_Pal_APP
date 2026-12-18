import { useSyncExternalStore } from 'react';

/**
 * Connection state of the native app (DC-039).
 *
 * The state comes from real traffic, not from the radio: any HTTP answer means the server is
 * reachable, a request that gets no answer means it is not. That is what the person needs to know
 * (Wi-Fi without internet is also "offline"), and it needs no extra native module or permission.
 */
export type ConnectionState = Readonly<{ online: boolean; /** Goes up by one each time the connection returns. */ reconnects: number }>;

export const PROBE_INTERVAL_MS = 10_000;
/** No answer after this long counts as no connection. Longer than the API's own 20 s provider limit. */
export const REQUEST_TIMEOUT_MS = 30_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class ConnectionMonitor {
  #state: ConnectionState = { online: true, reconnects: 0 };
  #probe: (() => Promise<unknown>) | null = null;
  #probing: Promise<void> | null = null;
  #answers = 0;
  #confirming = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  readonly #listeners = new Set<() => void>();

  get state() {
    return this.#state;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** The server answered, whatever the status. */
  answered() {
    this.#answers++;
    if (this.#state.online) return;
    this.#publish({ online: true, reconnects: this.#state.reconnects + 1 });
  }

  /**
   * A request ended without an answer. One request can fail alone, so the check decides: without this,
   * a single broken address would switch the app between offline and online and reload it forever.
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
    this.#publish({ ...this.#state, online: false });
  }

  /** The check that runs every few seconds while offline, and when the person asks for it. */
  setProbe(probe: (() => Promise<unknown>) | null) {
    this.#probe = probe;
    this.#schedule();
  }

  /** Runs the check now. Overlapping calls share one check. */
  check(): Promise<void> {
    if (!this.#probe) return Promise.resolve();
    this.#probing ??= this.#probe()
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.#probing = null;
      });
    return this.#probing;
  }

  /** Fresh state, for tests. */
  reset() {
    this.setProbe(null);
    this.#publish({ online: true, reconnects: 0 });
  }

  #publish(state: ConnectionState) {
    this.#state = state;
    this.#schedule();
    for (const listener of [...this.#listeners]) listener();
  }

  #schedule() {
    const wanted = !this.#state.online && this.#probe !== null;
    if (wanted && !this.#timer) this.#timer = setInterval(() => void this.check(), PROBE_INTERVAL_MS);
    if (!wanted && this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }
}

/** The app's one connection state. */
export const connection = new ConnectionMonitor();

/** Thrown instead of sending a request that cannot succeed right now. Nothing was sent. */
export class OfflineError extends TypeError {
  constructor() {
    super('No connection.');
  }
}

/**
 * Reports every outcome to the monitor and gives up after `timeoutMs`. A request the caller aborted
 * (sign-out, leaving a screen) says nothing about the connection, so it is not reported.
 */
export function monitoredFetch(fetchImpl: Fetch, monitor: ConnectionMonitor = connection, timeoutMs = REQUEST_TIMEOUT_MS): Fetch {
  return async (input, init = {}) => {
    const controller = new AbortController();
    const outer = init.signal;
    const forward = () => controller.abort();
    if (outer?.aborted) controller.abort();
    else outer?.addEventListener('abort', forward, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchImpl(input, { ...init, signal: controller.signal });
      monitor.answered();
      return response;
    } catch (error) {
      if (outer?.aborted) throw error;
      monitor.failed();
      throw timedOut ? new TypeError('The server did not answer in time.') : error;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', forward);
    }
  };
}

export function useConnection(): ConnectionState {
  return useSyncExternalStore(connection.subscribe, () => connection.state);
}
