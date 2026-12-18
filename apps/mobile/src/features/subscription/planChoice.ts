import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/**
 * DC-057 onboarding: the first time an account opens the app it is offered the plan choice, with
 * "Continue with Free" first. Only a yes/no "already shown" flag is kept, on this device, per account.
 * If the flag cannot be read, the choice is NOT shown: nothing may block the free app.
 */
export type ChoiceStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
};

const secure: ChoiceStore = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
};
let store: ChoiceStore = secure;
export const setChoiceStore = (next: ChoiceStore | null) => { store = next ?? secure; memory.clear(); notify(); };

const keyFor = (owner: string) => `planpal.plan-choice.v1.${owner.replace(/[^A-Za-z0-9._-]/g, '-')}`;
const memory = new Map<string, boolean>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** `seen` is null while loading. `markSeen` is called when the person chooses Free or leaves the choice. */
export function usePlanChoice(owner: string | null): { seen: boolean | null; markSeen: () => void } {
  const [, force] = useState(0);
  useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => (owner ? memory.get(owner) : undefined));
  useEffect(() => {
    if (!owner || memory.has(owner)) return;
    let live = true;
    store.get(keyFor(owner))
      .then((value) => { if (live) { memory.set(owner, value === 'seen'); notify(); force((n) => n + 1); } })
      .catch(() => { if (live) { memory.set(owner, true); notify(); force((n) => n + 1); } });
    return () => { live = false; };
  }, [owner]);
  const markSeen = useCallback(() => {
    if (!owner) return;
    memory.set(owner, true);
    notify();
    void store.set(keyFor(owner), 'seen').catch(() => undefined);
  }, [owner]);
  return { seen: owner ? memory.get(owner) ?? null : null, markSeen };
}
