import { MemorySecureStore, OWNER_A, OWNER_B } from '../../identity/__tests__/fakes';
import { savedTasks, savedToday } from '../saved';
import { OfflineStore, split } from '../store';

const setup = () => {
  const secure = new MemorySecureStore();
  return { secure, offline: new OfflineStore(secure, () => 1_000) };
};
const everything = (secure: MemorySecureStore) => [...secure.items.values()].join();

describe('offline store', () => {
  it('returns what was saved, also after a restart, with the time it was saved', async () => {
    const { secure, offline } = setup();
    expect(await offline.open(OWNER_A).write('draft', { title: 'Buy milk' })).toBe(true);
    const restarted = new OfflineStore(secure).open(OWNER_A);
    expect(await restarted.read('draft')).toEqual({ data: { title: 'Buy milk' }, savedAt: 1_000 });
  });

  it('keeps every entry small and device-only, and drops the pieces of the older value', async () => {
    const { secure, offline } = setup();
    const scope = offline.open(OWNER_A);
    const long = 'ğ🙂'.repeat(1_500);
    await scope.write('draft', long);
    await scope.write('draft', long);
    expect((await scope.read('draft'))?.data).toBe(long);
    for (const value of secure.items.values()) expect(Buffer.byteLength(value)).toBeLessThanOrEqual(2_048);
    expect(secure.options.every((options) => (options as { keychainAccessible: number }).keychainAccessible === secure.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY)).toBe(true);
    expect(secure.items.size).toBe(split(JSON.stringify(long)).length + 1);
    await scope.write('draft', 'short');
    expect(secure.items.size).toBe(2);
  });

  it('says so when a value is too large, and keeps the earlier one', async () => {
    const scope = setup().offline.open(OWNER_A);
    await scope.write('draft', 'first');
    expect(await scope.write('draft', 'x'.repeat(40_000))).toBe(false);
    expect((await scope.read('draft'))?.data).toBe('first');
  });

  it('an interrupted write leaves the earlier value whole', async () => {
    const { secure, offline } = setup();
    const scope = offline.open(OWNER_A);
    await scope.write('draft', 'first');
    secure.setItemAsync
      .mockImplementationOnce(async (key, value) => void secure.items.set(key, value))
      .mockRejectedValueOnce(new Error('killed'));
    expect(await scope.write('draft', 'second')).toBe(false);
    expect((await new OfflineStore(secure).open(OWNER_A).read('draft'))?.data).toBe('first');
  });

  it('never gives one account the data of another, and deletes it instead', async () => {
    const { secure, offline } = setup();
    await offline.open(OWNER_A).write('draft', 'A private task');
    // As if the app stopped before the purge of account A finished.
    const next = new OfflineStore(secure).open(OWNER_B);
    expect(await next.read('draft')).toBeNull();
    expect(everything(secure)).not.toContain('A private task');
  });

  it('switching accounts deletes the first account data without it being read', async () => {
    const { secure, offline } = setup();
    const a = offline.open(OWNER_A);
    await a.write('tasks', 'A private task');
    const b = offline.open(OWNER_B);
    await b.write('draft', 'B');
    expect(everything(secure)).not.toContain('A private task');
    expect(await a.read('draft')).toBeNull();
    expect((await b.read('draft'))?.data).toBe('B');
  });

  it('a purge also removes a write that had already started', async () => {
    const { secure, offline } = setup();
    const scope = offline.open(OWNER_A);
    const writing = scope.write('draft', 'x'.repeat(5_000));
    await Promise.resolve();
    await Promise.all([writing, offline.purge(), scope.write('draft', 'after sign-out')]);
    await offline.idle();
    expect(secure.items.size).toBe(0);
  });

  it('a purge deletes the rest when one deletion fails', async () => {
    const { secure, offline } = setup();
    const scope = offline.open(OWNER_A);
    await scope.write('draft', 'A private draft');
    await scope.write('tasks', 'A private list');
    secure.deleteItemAsync.mockRejectedValueOnce(new Error('busy'));
    await offline.purge();
    expect(everything(secure)).not.toContain('A private');
  });
});

describe('what is saved from the lists', () => {
  const task = { id: 't1', title: 'Write report', duration_minutes: 30, due_at: null, classification_status: 'classified' as const };

  it('leaves out notes and everything the list does not show', () => {
    const full = { ...task, notes: 'secret', goal_id: 'g' };
    expect(savedTasks.pack({ items: [full], more: false })).toEqual({ items: [task], more: false });
  });

  it('says that more tasks exist when the copy is shortened', () => {
    const many = Array.from({ length: 40 }, (_, index) => ({ ...task, id: `t${index}` }));
    const packed = savedTasks.pack({ items: many, more: false }) as { items: unknown[]; more: boolean };
    expect(packed.items).toHaveLength(30);
    expect(packed.more).toBe(true);
  });

  it('a plan saved on another day is not shown as today', () => {
    const data = { blocks: [], titles: {} };
    expect(savedToday.unpack(data, Date.now())).toEqual(data);
    expect(savedToday.unpack(data, Date.now() - 24 * 60 * 60 * 1000)).toBeNull();
  });
});
