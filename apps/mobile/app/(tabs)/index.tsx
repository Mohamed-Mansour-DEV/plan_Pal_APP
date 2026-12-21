import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';

import { DraftNotice, OfflineBanner, SavedNote } from '../../src/components/Offline';
import { ActionRow, Choice, BodyText, Button, EmptyState, MetaText, Notice, Page, SectionTitle, Surface } from '../../src/components/ui';
import { listTaskPages } from '../../src/features/api/pages';
import type { Api } from '../../src/features/api/client';
import { useApi } from '../../src/features/api/useApi';
import { useLoad } from '../../src/features/api/useLoad';
import { useConnection } from '../../src/features/offline/connection';
import { savedToday, type TodayData } from '../../src/features/offline/saved';
import { timeRange } from '../../src/features/planner/time';

async function loadToday(api: Api): Promise<TodayData> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setHours(23, 59, 59, 999);
  const [schedule, tasks] = await Promise.all([
    api.listSchedule({ from: start.toISOString(), to: end.toISOString() }),
    listTaskPages(api, { status: 'open' }, Number.MAX_SAFE_INTEGER),
  ]);
  return {
    blocks: [...schedule.items].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)),
    titles: Object.fromEntries(tasks.items.map((task) => [task.id, task.title])),
  };
}

export default function TodayScreen() {
  const router = useRouter();
  const api = useApi();
  const { state, reload } = useLoad(api ? () => loadToday(api) : null, 'today', { saved: savedToday });
  const { online } = useConnection();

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
      <OfflineBanner>You can still read saved data and write a task draft. Commands, planning and changes need a connection.</OfflineBanner>
      <DraftNotice />
      <Surface>
      <MetaText>{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</MetaText>
      <Button label="Add task" onPress={() => router.push('/task/new')} />
      <ActionRow>
        <Choice label="Build schedule" onPress={() => router.push('/plan')} disabled={!online} />
        <Choice label="Type a command" onPress={() => router.push('/command')} disabled={!online} />
        <Choice label="Browse templates" onPress={() => router.push('/templates')} disabled={!online} />
      </ActionRow>
      </Surface>
      {state.status === 'loading' ? <MetaText>Loading today…</MetaText> : null}
      {state.status === 'error' ? (
        <>
          <Notice tone="error">{state.message}</Notice>
          <Button label="Try again" kind="secondary" onPress={reload} />
        </>
      ) : null}
      {state.status === 'ready' ? <SavedNote savedAt={state.savedAt} /> : null}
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
