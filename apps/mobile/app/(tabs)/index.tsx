import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';

import { BodyText, Button, EmptyState, MetaText, Notice, Page, SectionTitle, Surface } from '../../src/components/ui';
import type { Api } from '../../src/features/api/client';
import type { ScheduleBlock } from '../../src/features/api/types';
import { useApi } from '../../src/features/api/useApi';
import { useLoad } from '../../src/features/api/useLoad';
import { timeRange } from '../../src/features/planner/time';

interface TodayData {
  blocks: ScheduleBlock[];
  titles: Record<string, string>;
}

async function loadToday(api: Api): Promise<TodayData> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
  const [schedule, tasks] = await Promise.all([
    api.listSchedule({ from: start.toISOString(), to: end.toISOString() }),
    api.listTasks({ status: 'open', limit: 50 }),
  ]);
  return {
    blocks: [...schedule.items].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)),
    titles: Object.fromEntries(tasks.items.map((task) => [task.id, task.title])),
  };
}

export default function TodayScreen() {
  const router = useRouter();
  const api = useApi();
  const { state, reload } = useLoad(api ? () => loadToday(api) : null, 'today');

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
    <Page testID="screen-today">
      <Button label="Add task" onPress={() => router.push('/task/new')} />
      <Button label="Type a command" kind="secondary" onPress={() => router.push('/command')} accessibilityHint="Describe what you want and check it before it happens" />
      {state.status === 'loading' ? <MetaText>Loading today…</MetaText> : null}
      {state.status === 'error' ? (
        <>
          <Notice tone="error">{state.message}</Notice>
          <Button label="Try again" kind="secondary" onPress={reload} />
        </>
      ) : null}
      {state.status === 'ready' && state.data.blocks.length === 0 ? (
        <EmptyState title="Nothing planned for today" next="Add a task to start your day." note={null} />
      ) : null}
      {state.status === 'ready' && state.data.blocks.length > 0 ? (
        <Surface>
          <SectionTitle>Today</SectionTitle>
          {state.data.blocks.map((block) => (
            <BodyText key={block.id}>{`${timeRange(block.start_at, block.end_at)}: ${state.data.titles[block.task_id] ?? 'Task'}`}</BodyText>
          ))}
        </Surface>
      ) : null}
    </Page>
  );
}
