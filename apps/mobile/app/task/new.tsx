import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';

import { Button, MetaText, Notice, Page, TextField } from '../../src/components/ui';
import { describeError } from '../../src/features/api/errors';
import { useApi } from '../../src/features/api/useApi';
import { parseDuration, parseTitle } from '../../src/features/tasks/form';

/** Add a task to the Inbox list. Title is the only required field. */
export default function NewTaskScreen() {
  const router = useRouter();
  const api = useApi();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [duration, setDuration] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!api || busy) return;
    const parsedTitle = parseTitle(title);
    if (!parsedTitle.ok) return setError(parsedTitle.message);
    const parsedDuration = parseDuration(duration);
    if (!parsedDuration.ok) return setError(parsedDuration.message);
    setBusy(true);
    setError(null);
    try {
      await api.createTask({
        title: parsedTitle.value,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(parsedDuration.value !== null ? { duration_minutes: parsedDuration.value } : {}),
      });
      router.back();
    } catch (failure) {
      setError(describeError(failure));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-new-task">
        <TextField label="Title" nativeID="new-task-title" value={title} onChangeText={setTitle} returnKeyType="next" editable={!busy} />
        <TextField label="Notes" nativeID="new-task-notes" value={notes} onChangeText={setNotes} editable={!busy} />
        <TextField
          label="Duration in minutes (optional)"
          nativeID="new-task-duration"
          value={duration}
          onChangeText={setDuration}
          keyboardType="number-pad"
          editable={!busy}
        />
        <MetaText>A duration lets the planner place this task. You can add it later.</MetaText>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button label="Add task" onPress={save} disabled={busy || title.trim() === '' || !api} />
        <Button label="Cancel" kind="secondary" onPress={() => router.back()} disabled={busy} />
      </Page>
    </KeyboardAvoidingView>
  );
}
