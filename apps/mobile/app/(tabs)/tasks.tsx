import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable } from 'react-native';

import { DraftNotice, OfflineBanner, SavedNote } from '../../src/components/Offline';
import { ActionRow, Choice, BodyText, Button, EmptyState, MetaText, Notice, Page, Surface, TextField } from '../../src/components/ui';
import { useApi } from '../../src/features/api/useApi';
import { listTaskPages } from '../../src/features/api/pages';
import { useLoad } from '../../src/features/api/useLoad';
import { useConnection } from '../../src/features/offline/connection';
import { savedTasks, type TaskRow } from '../../src/features/offline/saved';
import { useTheme } from '../../src/theme/useTheme';

export default function TasksScreen() {
  const router = useRouter();
  const theme = useTheme();
  const api = useApi();
  const { online } = useConnection();
  // DC-053: one page at first; "Show more tasks" reads the next page too, so every open task can be reached.
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const [status, setStatus] = useState<'open' | 'completed'>('open');
  const [quadrant, setQuadrant] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4' | null>(null);
  const normal = !q && !quadrant && status === 'open';
  const { state, reload } = useLoad(api ? () => listTaskPages(api, { status, ...(q ? { q } : {}), ...(quadrant ? { quadrant } : {}) }, pages) : null,
    normal ? `open-tasks:${pages}` : JSON.stringify([q, status, quadrant, pages]), normal ? { saved: savedTasks } : {});

  // Coming back from the add or detail screen shows the change without a pull-to-refresh.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      reload();
    }, [reload]),
  );

  return (
    <Page testID="screen-tasks">
      <OfflineBanner>You can still read this list and write a task draft. Opening or changing a task needs a connection.</OfflineBanner>
      <DraftNotice />
      <Button label="Add task" onPress={() => router.push('/task/new')} />
      <Surface>
        <TextField label="Search tasks" nativeID="task-search" value={search} onChangeText={setSearch}
          onSubmitEditing={() => { if (online && search.trim().length <= 200) { setPages(1); setQuery(search.trim()); } }} />
        <ActionRow>
          <Choice label="Search" disabled={!online || search.trim().length > 200} onPress={() => { setPages(1); setQuery(search.trim()); }} />
          <Choice label={status === 'open' ? 'Show completed' : 'Show open'} disabled={!online} onPress={() => { setPages(1); setStatus(status === 'open' ? 'completed' : 'open'); }} />
          {!normal ? <Choice label="Reset filters" title="Reset" onPress={() => { setPages(1); setQuery(''); setSearch(''); setStatus('open'); setQuadrant(null); }} /> : null}
        </ActionRow>
        <ActionRow>
          {([null,'Q1','Q2','Q3','Q4'] as const).map(k => <Choice key={k ?? 'All'} title={k ?? 'All'} label={'Priority: ' + (k ?? 'All')} active={quadrant === k} disabled={!online}
            onPress={() => { setPages(1); setQuadrant(k); }} />)}
        </ActionRow>
      </Surface>
      {state.status === 'loading' ? <MetaText>Loading tasks…</MetaText> : null}
      {state.status === 'error' ? (
        <>
          <Notice tone="error">{state.message}</Notice>
          <Button label="Try again" kind="secondary" onPress={reload} />
        </>
      ) : null}
      {state.status === 'ready' ? <SavedNote savedAt={state.savedAt} /> : null}
      {state.status === 'ready' && state.data.items.length === 0 ? (
        <EmptyState title={normal ? 'No tasks yet' : 'No matching tasks'} next={normal ? 'Add your first task. It goes to your Inbox list.' : 'Try different filters.'} note={null} />
      ) : null}
      {state.status === 'ready'
        ? state.data.items.map((task) => (
            <Pressable
              key={task.id}
              accessibilityRole="button"
              accessibilityLabel={taskLabel(task)}
              accessibilityHint="Opens the task"
              style={{ minHeight: theme.touchTarget }}
              onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
            >
              <Surface>
                <BodyText>{task.title}</BodyText>
                <MetaText>{taskMeta(task)}</MetaText>
              </Surface>
            </Pressable>
          ))
        : null}
      {state.status === 'ready' && state.data.more && online ? (
        <Button label="Show more tasks" kind="secondary" onPress={() => setPages((count) => count + 1)} accessibilityHint="Loads the next open tasks" />
      ) : null}
      {state.status === 'ready' && state.data.more && !online ? <MetaText>More open tasks are not listed here. Connect to see them.</MetaText> : null}
    </Page>
  );
}

function taskLabel(task: TaskRow): string {
  return `${task.title}. ${taskMeta(task)}`;
}

function taskMeta(task: TaskRow): string {
  const parts: string[] = [];
  parts.push(task.classification_status === 'classified' ? 'Prioritised' : 'Needs a priority');
  if (task.duration_minutes) parts.push(`${task.duration_minutes} min`);
  if (task.due_at) parts.push(`Due ${new Date(task.due_at).toLocaleDateString()}`);
  return parts.join(' · ');
}
