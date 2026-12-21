import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';

import { Context } from '../../src/features/tasks/Context';
import { OfflineBanner, SavedNote } from '../../src/components/Offline';
import { BodyText, Button, MetaText, Notice, Page, SectionTitle, Surface, TextField } from '../../src/components/ui';
import type { Api } from '../../src/features/api/client';
import { describeError } from '../../src/features/api/errors';
import type { Quadrant, TaskDetail } from '../../src/features/api/types';
import { useApi } from '../../src/features/api/useApi';
import { useLoad } from '../../src/features/api/useLoad';
import { useConnection } from '../../src/features/offline/connection';
import { localMinute, parseMinute } from '../../src/features/planner/time';
import { parseDuration, parseTitle } from '../../src/features/tasks/form';
import { useTheme } from '../../src/theme/useTheme';

const QUADRANTS: Quadrant[] = ['Q1', 'Q2', 'Q3', 'Q4'];

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const { state, reload } = useLoad(api && id ? () => api.getTask(id) : null, `task-${id}`, { refreshOnReconnect: false });

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Page testID="screen-task-detail">
        <OfflineBanner>Changing a task needs a connection. What you typed here stays on screen but is not saved.</OfflineBanner>
        {state.status === 'loading' ? <MetaText>Loading task…</MetaText> : null}
        {state.status === 'error' ? (
          <>
            <Notice tone="error">{state.message}</Notice>
            <Button label="Try again" kind="secondary" onPress={reload} />
          </>
        ) : null}
        {state.status === 'ready' ? <SavedNote savedAt={state.savedAt} /> : null}
        {state.status === 'ready' ? <DetailBody key={state.data.task.version} detail={state.data} reload={reload} /> : null}
      </Page>
    </KeyboardAvoidingView>
  );
}

function DetailBody({ detail, reload }: { detail: TaskDetail; reload: () => void }) {
  const api = useApi();
  const router = useRouter();
  const theme = useTheme();
  const { task, classification } = detail;
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? '');
  const [context, setContext] = useState({ list_id: task.list_id, goal_id: task.goal_id ?? '', consequence: task.consequence ?? '' });
  const [deadline, setDeadline] = useState(localMinute(task.due_at));
  const [duration, setDuration] = useState(task.duration_minutes == null ? '' : String(task.duration_minutes));
  const [sending, setBusy] = useState(false);
  const { online } = useConnection();
  /** Actions are off while one runs and while offline. Typing is still possible offline. */
  const busy = sending || !online;
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const completed = task.status === 'completed';

  async function run(action: (api: Api) => Promise<unknown>, after: 'reload' | 'back' = 'reload') {
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    try {
      await action(api);
      if (after === 'back') router.back();
      else reload();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const parsedTitle = parseTitle(title);
    if (!parsedTitle.ok) return setError(parsedTitle.message);
    const parsedDuration = parseDuration(duration);
    if (!parsedDuration.ok) return setError(parsedDuration.message);
    const due = parseMinute(deadline);
    if (deadline.trim() && !due) return setError('Enter a valid deadline as YYYY-MM-DD HH:mm.');
    void run((client) =>
      client.patchTask(task.id, task.version, { title: parsedTitle.value,
        ...(context.goal_id !== (task.goal_id ?? '') ? { goal_id: context.goal_id || null } : {}),
        ...(context.list_id !== task.list_id ? { list_id: context.list_id } : {}),
        ...(context.consequence !== (task.consequence ?? '') ? { consequence: context.consequence.trim() || null } : {}),
         notes: notes.trim(), duration_minutes: parsedDuration.value, ...(deadline !== localMinute(task.due_at) ? { due_at: due } : {}) }),
    );
  }

  return (
    <>
      <Surface>
        <SectionTitle>{task.title}</SectionTitle>
        <MetaText>{completed ? 'Completed' : 'Open'}</MetaText>
        <BodyText>{classification.explanation || (classification.quadrant ? 'Prioritised.' : 'No priority yet. Pick one below.')}</BodyText>
        {classification.stale ? <MetaText>This task changed since it was prioritised. Check the priority.</MetaText> : null}
        {detail.block ? <MetaText>{`Scheduled ${new Date(detail.block.start_at).toLocaleString()}`}</MetaText> : null}
      </Surface>

      <SectionTitle>Priority</SectionTitle>
      {QUADRANTS.map((quadrant) => (
        <Button
          key={quadrant}
          label={theme.quadrant[quadrant].label}
          kind={classification.quadrant === quadrant ? 'primary' : 'secondary'}
          disabled={busy}
          accessibilityHint="Sets the priority of this task"
          onPress={() => void run((client) => client.setPriority(task.id, task.version, quadrant))}
        />
      ))}

      <SectionTitle>Details</SectionTitle>
      {!busy ? <Context selection={context} change={fields => setContext(old => ({ ...old, ...fields }))} /> : null}
      <TextField label="Title" nativeID="task-title" value={title} onChangeText={setTitle} editable={!sending} />
      <TextField label="Deadline (optional, YYYY-MM-DD HH:mm, phone time)" nativeID="edit-deadline" value={deadline} onChangeText={setDeadline} editable={!sending} />
      <TextField label="Notes" nativeID="task-notes" value={notes} onChangeText={setNotes} editable={!sending} />
      <TextField
        label="Duration in minutes (optional)"
        nativeID="task-duration"
        value={duration}
        onChangeText={setDuration}
        keyboardType="number-pad"
        editable={!sending}
      />
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button label="Save changes" onPress={save} disabled={busy} />
      <Button
        label={completed ? 'Reopen task' : 'Mark complete'}
        kind="secondary"
        disabled={busy}
        onPress={() => void run((client) => client.patchTask(task.id, task.version, { status: completed ? 'open' : 'completed' }))}
      />

      {confirmDelete ? (
        <Surface>
          <BodyText>Delete this task? This cannot be undone.</BodyText>
          <Button label="Delete task" disabled={busy} onPress={() => void run((client) => client.deleteTask(task.id, task.version), 'back')} />
          <Button label="Keep task" kind="secondary" disabled={sending} onPress={() => setConfirmDelete(false)} />
        </Surface>
      ) : (
        <Button label="Delete" kind="secondary" disabled={busy} onPress={() => setConfirmDelete(true)} />
      )}
    </>
  );
}
