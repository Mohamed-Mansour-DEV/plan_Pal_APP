import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { useOfflineScope } from '../features/identity/IdentityProvider';
import { connection, useConnection } from '../features/offline/connection';
import { hasText, readDraft } from '../features/offline/draft';
import { BodyText, Button, MetaText, Notice, SectionTitle, Surface } from './ui';

/** Says that the app is offline and what still works. Nothing is shown while online. */
export function OfflineBanner({ children }: { children: string }) {
  const { online } = useConnection();
  const [checking, setChecking] = useState(false);
  if (online) return null;
  async function check() {
    setChecking(true);
    await connection.check();
    setChecking(false);
  }
  return (
    <Surface>
      <SectionTitle>You are offline</SectionTitle>
      <Notice tone="info">{children}</Notice>
      <Button label={checking ? 'Checking…' : 'Check again'} kind="secondary" onPress={() => void check()} disabled={checking} />
    </Surface>
  );
}

function when(time: number) {
  const date = new Date(time);
  const clock = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? clock : `${date.toLocaleDateString()} ${clock}`;
}

/** Marks data that is not a live answer. */
export function SavedNote({ savedAt }: { savedAt: number | null }) {
  if (savedAt === null) return null;
  return <MetaText>{`Saved data from ${when(savedAt)}. It may be out of date.`}</MetaText>;
}

/** Points to a draft that was never added. It is never sent without the person opening it. */
export function DraftNotice() {
  const router = useRouter();
  const scope = useOfflineScope();
  const [title, setTitle] = useState<string | null>(null);
  const read = useCallback(() => {
    let live = true;
    void scope?.read('draft').then((saved) => {
      const draft = saved ? readDraft(saved.data) : null;
      if (live) setTitle(draft && hasText(draft) ? draft.title.trim() || 'Untitled task' : null);
    });
    return () => {
      live = false;
    };
  }, [scope]);
  // On a cold launch the first screen is mounted before navigation can report its focus.
  useEffect(read, [read]);
  useFocusEffect(read);
  if (title === null) return null;
  return (
    <Surface>
      <SectionTitle>Task draft not added yet</SectionTitle>
      <BodyText>{title}</BodyText>
      <Button label="Review draft" kind="secondary" onPress={() => router.push('/task/new')} accessibilityHint="Opens the draft. Nothing is sent until you add it." />
    </Surface>
  );
}
