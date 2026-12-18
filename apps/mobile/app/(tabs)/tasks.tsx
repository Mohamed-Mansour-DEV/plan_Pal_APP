import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { Pressable } from 'react-native';

import { DraftNotice, OfflineBanner, SavedNote } from '../../src/components/Offline';
import { BodyText, Button, EmptyState, MetaText, Notice, Page, Surface } from '../../src/components/ui';
import { useApi } from '../../src/features/api/useApi';
import { useLoad } from '../../src/features/api/useLoad';
import { savedTasks, taskRows, type TaskRow } from '../../src/features/offline/saved';
import { useTheme } from '../../src/theme/useTheme';

export default function TasksScreen() {
  const router = useRouter();
  const theme = useTheme();
  const api = useApi();
  const { state, reload } = useLoad(api ? async () => taskRows(await api.listTasks({ status: 'open', limit: 50 })) : null, 'open-tasks', { saved: savedTasks });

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
      {state.status === 'loading' ? <MetaText>Loading tasks…</MetaText> : null}
      {state.status === 'error' ? (
        <>
          <Notice tone="error">{state.message}</Notice>
          <Button label="Try again" kind="secondary" onPress={reload} />
        </>
      ) : null}
      {state.status === 'ready' ? <SavedNote savedAt={state.savedAt} /> : null}
      {state.status === 'ready' && state.data.items.length === 0 ? (
        <EmptyState title="No tasks yet" next="Add your first task. It goes to your Inbox list." note={null} />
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
      {state.status === 'ready' && state.data.more ? <MetaText>More open tasks are not listed here.</MetaText> : null}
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
