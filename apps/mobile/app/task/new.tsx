import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';

import { Context } from '../../src/features/tasks/Context';
import { OfflineBanner } from '../../src/components/Offline';
import { ActionRow, Choice, BodyText, Button, MetaText, Notice, Page, SectionTitle, Surface, TextField } from '../../src/components/ui';
import { useApi } from '../../src/features/api/useApi';
import { useConnection } from '../../src/features/offline/connection';
import { hasText, needsReview, submitDraft, type TaskDraft } from '../../src/features/offline/draft';
import { useTaskDraft } from '../../src/features/offline/useTaskDraft';
import { newIdempotencyKey, parseMinute } from '../../src/features/planner/time';
import { parseDuration, parseTitle } from '../../src/features/tasks/form';

/**
 * Add a task to the Inbox list. Title is the only required field.
 *
 * What is typed stays on the device as a draft until it is added or discarded (DC-039). It is only
 * ever sent by pressing Add task, and a repeated send never adds the task twice.
 */
export default function NewTaskScreen() {
  const router = useRouter();
  const api = useApi();
  const { online } = useConnection();
  const { draft, unsaved, change, remember, clear, stored } = useTaskDraft();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const review = conflict || (draft !== null && needsReview(draft));
  const editable = draft !== null && !busy;

  async function send(current: TaskDraft) {
    if (!api || busy) return;
    const title = parseTitle(current.title);
    if (!title.ok) return setError(title.message);
    const duration = parseDuration(current.duration);
    if (!duration.ok) return setError(duration.message);
    const due = parseMinute(current.deadline ?? '');
    if (current.deadline?.trim() && !due) return setError('Enter the deadline as YYYY-MM-DD HH:mm in phone time.');
    setBusy(true);
    setError(null);
    const result = await submitDraft(
      api,
      current,
      {
        title: title.value,
        ...(current.list_id ? { list_id: current.list_id } : {}),
        ...(current.goal_id ? { goal_id: current.goal_id } : {}),
        ...(current.consequence?.trim() ? { consequence: current.consequence.trim() } : {}),
        ...(due ? { due_at: due } : {}),
        ...(current.notes.trim() ? { notes: current.notes.trim() } : {}),
        ...(duration.value !== null ? { duration_minutes: duration.value } : {}),
      },
      remember,
    );
    if (result.kind === 'added') {
      await clear();
      if (current.priority) {
        try {
          await api.setPriority(result.task.id, result.task.version, current.priority);
        } catch {
          // The task exists. Never resubmit it because a separate priority write failed.
          router.replace({ pathname: '/task/[id]', params: { id: result.task.id } });
          return;
        }
      }
      router.back();
      return;
    }
    setBusy(false);
    if (result.kind === 'review') setConflict(true);
    if (result.kind === 'rejected') setError(result.message);
  }

  async function discard() {
    await clear();
    router.back();
  }

  function addAsAnother() {
    if (!draft) return;
    const key = newIdempotencyKey();
    change({ key, attemptedAt: null });
    setConflict(false);
    void send({ ...draft, key, attemptedAt: null });
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-new-task">
        <OfflineBanner>{stored ? 'You can write the task now. It stays on this device as a draft. Add it when you are connected.' : 'Add the task when you are connected.'}</OfflineBanner>
        <TextField label="Title" nativeID="new-task-title" value={draft?.title ?? ''} onChangeText={(title) => change({ title })} returnKeyType="next" editable={editable} />
        {draft && online && !busy ? <Context selection={draft} change={change} /> : null}
        <TextField label="Deadline (optional, YYYY-MM-DD HH:mm, phone time)" nativeID="new-deadline" value={draft?.deadline ?? ''} onChangeText={(deadline) => change({ deadline })} editable={editable} />
        <TextField label="Notes" nativeID="new-task-notes" value={draft?.notes ?? ''} onChangeText={(notes) => change({ notes })} editable={editable} />
        <TextField
          label="Duration in minutes (optional)"
          nativeID="new-task-duration"
          value={draft?.duration ?? ''}
          onChangeText={(duration) => change({ duration })}
          keyboardType="number-pad"
          editable={editable}
        />
        <ActionRow>
          {[15,30,60,90].map(n => <Choice key={n} label={n + ' min'} active={draft?.duration === String(n)}
            disabled={!editable} onPress={() => change({ duration: String(n) })} />)}
        </ActionRow>
        <SectionTitle>Priority</SectionTitle>
        <MetaText>Choose a priority and duration to schedule this task. Tap again to clear.</MetaText>
        <ActionRow>
          {(['Q1','Q2','Q3','Q4'] as const).map(q => <Choice key={q} label={q + ' · ' + ({Q1:'Do first',Q2:'Schedule',Q3:'Quick',Q4:'Later'})[q]}
            active={draft?.priority === q} disabled={!editable} onPress={() => change({ priority: draft?.priority === q ? null : q })} />)}
        </ActionRow>
        {unsaved ? <Notice tone="error">This draft could not be saved on this device. Keep this screen open until the task is added.</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {review ? (
          <Surface>
            <SectionTitle>Check your tasks first</SectionTitle>
            <BodyText>This draft was sent before and may already be in your tasks, maybe with the earlier text. Nothing was added now.</BodyText>
            <Button label="View tasks" onPress={() => router.dismissTo('/tasks')} disabled={busy} />
            <Button label="Add as another task" kind="secondary" onPress={addAsAnother} disabled={busy || !online || !api} />
          </Surface>
        ) : (
          <>
            {draft?.attemptedAt && !busy ? (
              <Notice tone="info">The server did not confirm that this task was added. Your draft is still here. Adding it again is safe: the task is added only once.</Notice>
            ) : null}
            <Button label={busy ? 'Adding…' : 'Add task'} onPress={() => draft && void send(draft)} disabled={!editable || !online || draft.title.trim() === '' || !api} />
          </>
        )}
        {draft && hasText(draft) ? <Button label="Discard draft" kind="secondary" onPress={() => void discard()} disabled={busy} /> : null}
        <Button label="Cancel" kind="secondary" onPress={() => router.back()} disabled={busy} accessibilityHint="Closes this screen. What you typed stays as a draft." />
      </Page>
    </KeyboardAvoidingView>
  );
}
