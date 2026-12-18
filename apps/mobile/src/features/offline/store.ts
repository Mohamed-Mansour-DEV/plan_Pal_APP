import type { SecureStoreApi } from '../identity/storage';

/**
 * What the app keeps on the device for offline use (DC-039): one text draft and a small copy of two
 * lists. Nothing else is stored, and nothing here is ever sent to the server by itself.
 *
 * - Encrypted by the OS (Keychain/Keystore through expo-secure-store), this device only, the same
 *   protection as the session. No second storage library or permission is needed.
 * - Every value carries its owner. Another account never gets it, and it is deleted instead.
 * - `purge()` runs on sign-out, account switch, a rejected session and account deletion.
 */
export const OFFLINE_NAMES = ['draft', 'today', 'tasks'] as const;
export type OfflineName = (typeof OFFLINE_NAMES)[number];
export type Saved = Readonly<{ data: unknown; savedAt: number }>;

const PREFIX = 'planpal.offline.';
/** Keychain and Keystore entries are meant for small values, so larger ones are split. */
const CHUNK_BYTES = 1800;
const MAX_CHUNKS = 12;

type Slot = 0 | 1;
type Head = { owner: string; savedAt: number; slot: Slot; count: number };

const headKey = (name: OfflineName) => `${PREFIX}${name}`;
const chunkKey = (name: OfflineName, slot: Slot, index: number) => `${PREFIX}${name}.${slot}.${index}`;

function byteLength(character: string) {
  const code = character.codePointAt(0)!;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/** Splits on whole characters so no piece is larger than the limit. */
export function split(text: string, limit = CHUNK_BYTES): string[] {
  const parts: string[] = [];
  let part = '';
  let size = 0;
  for (const character of text) {
    const bytes = byteLength(character);
    if (size + bytes > limit) {
      parts.push(part);
      part = '';
      size = 0;
    }
    part += character;
    size += bytes;
  }
  parts.push(part);
  return parts;
}

function parseHead(text: string | null): Head | null {
  if (!text) return null;
  try {
    const head = JSON.parse(text) as Partial<Head>;
    return typeof head.owner === 'string' &&
      typeof head.savedAt === 'number' &&
      (head.slot === 0 || head.slot === 1) &&
      Number.isInteger(head.count) &&
      head.count! >= 1 &&
      head.count! <= MAX_CHUNKS
      ? (head as Head)
      : null;
  } catch {
    return null;
  }
}

/** Access for one signed-in account. Stops working as soon as that account is gone. */
export type OfflineScope = Readonly<{
  ownerId: string;
  read(name: OfflineName): Promise<Saved | null>;
  /** False when the value could not be saved, so a screen never claims that it was. */
  write(name: OfflineName, data: unknown): Promise<boolean>;
  remove(name: OfflineName): Promise<void>;
}>;

export class OfflineStore {
  readonly #options;
  #scope: OfflineScope | null = null;
  /** One operation at a time: a purge always runs after, and removes, any write that started before it. */
  #tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: SecureStoreApi,
    private readonly now: () => number = Date.now,
  ) {
    this.#options = { keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  }

  get scope() {
    return this.#scope;
  }

  /** Starts access for this account. Data saved for any other account is never returned. */
  open(ownerId: string): OfflineScope {
    if (this.#scope?.ownerId === ownerId) return this.#scope;
    // Deleted before anything of the new account is written.
    if (this.#scope) void this.purge();
    const live = () => this.#scope === scope;
    const scope: OfflineScope = {
      ownerId,
      read: (name) => this.#queue(null, () => (live() ? this.#read(name, ownerId) : Promise.resolve(null))),
      write: (name, data) => this.#queue(false, () => (live() ? this.#write(name, ownerId, data) : Promise.resolve(false))),
      remove: (name) => this.#queue(undefined, () => (live() ? this.#remove(name) : Promise.resolve())),
    };
    this.#scope = scope;
    return scope;
  }

  /** Ends access at once and deletes everything. */
  purge(): Promise<void> {
    this.#scope = null;
    return this.#queue(undefined, async () => {
      for (const name of OFFLINE_NAMES) await this.#remove(name);
    });
  }

  /** Resolves when everything asked for so far is done. */
  async idle() {
    await this.#tail;
  }

  #queue<T>(fallback: T, run: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(run).catch(() => fallback);
    this.#tail = result;
    return result;
  }

  async #read(name: OfflineName, ownerId: string): Promise<Saved | null> {
    const raw = await this.store.getItemAsync(headKey(name), this.#options);
    if (!raw) return null;
    const head = parseHead(raw);
    if (!head || head.owner !== ownerId) {
      await this.#remove(name);
      return null;
    }
    const parts = await Promise.all(
      Array.from({ length: head.count }, (_, index) => this.store.getItemAsync(chunkKey(name, head.slot, index), this.#options)),
    );
    try {
      if (parts.some((part) => part === null)) throw new Error('Incomplete value.');
      return { data: JSON.parse(parts.join('')) as unknown, savedAt: head.savedAt };
    } catch {
      await this.#remove(name);
      return null;
    }
  }

  async #write(name: OfflineName, ownerId: string, data: unknown): Promise<boolean> {
    const parts = split(JSON.stringify(data));
    if (parts.length > MAX_CHUNKS) return false;
    const before = parseHead(await this.store.getItemAsync(headKey(name), this.#options));
    const slot: Slot = before?.slot === 0 ? 1 : 0;
    // Write the other slot first and switch the head last: if the app stops half way, the previous value is still whole.
    for (const [index, part] of parts.entries()) await this.store.setItemAsync(chunkKey(name, slot, index), part, this.#options);
    const head: Head = { owner: ownerId, savedAt: this.now(), slot, count: parts.length };
    await this.store.setItemAsync(headKey(name), JSON.stringify(head), this.#options);
    if (before) await this.#removeChunks(name, before.slot, before.count);
    return true;
  }

  async #removeChunks(name: OfflineName, slot: Slot, count: number) {
    await this.#delete(Array.from({ length: count }, (_, index) => chunkKey(name, slot, index)));
  }

  /** Tries every key, so one failed deletion never keeps the others. A failed one is tried once more. */
  async #delete(keys: string[]) {
    const attempt = (key: string) => this.store.deleteItemAsync(key, this.#options);
    await Promise.all(keys.map((key) => attempt(key).catch(() => attempt(key)).catch(() => undefined)));
  }

  /** Deletes every possible entry, also pieces left behind by an interrupted write. */
  async #remove(name: OfflineName) {
    await this.#delete([headKey(name)]);
    await this.#removeChunks(name, 0, MAX_CHUNKS);
    await this.#removeChunks(name, 1, MAX_CHUNKS);
  }
}
