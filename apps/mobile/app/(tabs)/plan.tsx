import { useRouter, useFocusEffect } from 'expo-router';
import { listTaskPages } from '../../src/features/api/pages';
import { useCallback, useRef, useState } from 'react';
import { Pressable } from 'react-native';

import { OfflineBanner, SavedNote } from '../../src/components/Offline';
import { ActionRow, Choice, BodyText, Button, EmptyState, MetaText, Notice, Page, SectionTitle, Surface, TextField } from '../../src/components/ui';
import type { Api } from '../../src/features/api/client';
import { describeError } from '../../src/features/api/errors';
import type { PlanProposal, ScheduleBlock } from '../../src/features/api/types';
import { useApi } from '../../src/features/api/useApi';
import { useLoad } from '../../src/features/api/useLoad';
import { useConnection } from '../../src/features/offline/connection';
import { dayLabel, localMinute, parseMinute, groupByDay, newIdempotencyKey, planWindow, timeRange } from '../../src/features/planner/time';
import { useTheme } from '../../src/theme/useTheme';

interface PlanData {
  range: string;
  version: number;
  tasks: Awaited<ReturnType<Api['listTasks']>>['items'];
  blocks: ScheduleBlock[];
  titles: Record<string, string>;
}

async function loadPlan(api: Api, range: ReturnType<typeof planWindow>): Promise<PlanData> {
  const [schedule, tasks] = await Promise.all([api.listSchedule(range), listTaskPages(api, { status: 'open' }, Number.MAX_SAFE_INTEGER)]);
  return { range: range.from, tasks: tasks.items, version: schedule.schedule_version, blocks: schedule.items, titles: Object.fromEntries(tasks.items.map((task) => [task.id, task.title])) };
}

export default function PlanScreen() {
  const api = useApi();
  const router = useRouter();
  const [week, setWeek] = useState(0);
  const anchor = new Date();
  anchor.setDate(anchor.getDate() + 7 * week);
  const range = planWindow(anchor);
  const { state, reload } = useLoad(api ? () => loadPlan(api, range) : null, 'plan:' + range.from);
  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    if (first.current) first.current = false;
    else reload();
  }, [reload]));
  const { online } = useConnection();
  const [proposal, setProposal] = useState<PlanProposal | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());

  const titles = state.status === 'ready' ? state.data.titles : {};

  const [q3, setQ3] = useState(false);
  const [q4, setQ4] = useState(false);
  const [replan, setReplan] = useState(false);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [windows, setWindows] = useState<Awaited<ReturnType<Api['freeTimes']>>>([]);
  const data = state.status === 'ready' && state.data.range === range.from ? state.data : null;
  const off = busy || !api || !online;
  const auto = data?.blocks.filter(b => !b.locked && b.source === 'auto').map(b => b.task_id) ?? [];

  async function manage(action?: (client: Api) => Promise<void>) {
    if (!api || busy || !online) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      if (action) {
        await action(api);
        reload();
        setDone('Schedule updated.');
      }
      setWindows(await api.freeTimes(range));
      setEditing(true);
    } catch (failure) {
      setError(describeError(failure));
      reload();
    } finally {
      setBusy(false);
    }
  }

  function addTime() {
    const a = parseMinute(start);
    const b = parseMinute(end);

    if (!a || !b || a >= b || a < range.from || b > range.to || Date.parse(b) <= Date.now())
      return setError('Use YYYY-MM-DD HH:mm. Choose a remaining interval in the displayed week.');
    void manage(client => client.addTime(a, b));
  }

  function place(id: string, block?: ScheduleBlock) {
    const task = data?.tasks.find(t => t.id === id);
    const a = parseMinute(start);
    if (!task?.duration_minutes || !data) return setError('Add a duration in Tasks first.');
    if (!a || Date.parse(a) < Date.now()) return setError('Enter a future start in YYYY-MM-DD HH:mm format.');
    const b = new Date(Date.parse(a) + task.duration_minutes * 60000).toISOString();
    if (a < range.from || b > range.to || (task.due_at && Date.parse(b) > Date.parse(task.due_at)))
      return setError('Choose an earlier time within this week and before the deadline.');
    void manage(client => client.placeTask(task, data.version, a, b, block));
  }
  function navigate(offset: number) {
    setEditing(false); setWindows([]); setStart(''); setEnd(''); setReplan(false);
    setWeek(offset); setDone(null); setError(null);
  }

  async function createPlan(hours?: [number, number]) {
    if (!api || busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const window = range;
      if (hours) await api.addFreeHours(window, ...hours);
      const next = await api.proposePlan({ ...window, include_Q3: q3, include_Q4: q4, ...(replan ? { replan_task_ids: auto } : {}) });
      keyRef.current = newIdempotencyKey();
      setEditing(false);
      setProposal(next);
      setSelected(next.placements.map((placement) => placement.id));
    } catch (failure) {
      setError(hours ? 'Some hours may already be saved. Retry the same option. ' + describeError(failure) : describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!api || !proposal || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.applyPlan(proposal, selected, keyRef.current);
      setDone(`Plan applied. ${selected.length} ${selected.length === 1 ? 'task' : 'tasks'} scheduled.`);
      setProposal(null);
      reload();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  return (
    <Page testID="screen-plan">
      <OfflineBanner>Planning needs a connection. Your schedule loads again when you are connected.</OfflineBanner>
      {!proposal ? <Surface>
        <SectionTitle>{dayLabel(range.from) + ' – ' + dayLabel(range.to)}</SectionTitle>
        <MetaText>{data ? data.blocks.length + ' scheduled · ' + data.tasks.length + ' open tasks' : 'Weekly agenda'}</MetaText>
        <ActionRow>
          <Choice label="Previous week" title="‹ Previous" disabled={busy} onPress={() => navigate(week-1)} />
          <Choice label="Return to today" title="Today" active={week === 0} disabled={busy} onPress={() => navigate(0)} />
          <Choice label="Next week" title="Next ›" disabled={busy} onPress={() => navigate(week+1)} />
        </ActionRow>
      </Surface> : null}
      {data && !data.tasks.length && !proposal ? <Button label="Add task" onPress={() => router.push('/task/new')} /> : null}
      {!proposal && week >= 0 && data?.tasks.length !== 0 ? <Button label="Plan my week" onPress={() => void createPlan()} disabled={busy || !api || !online || proposal !== null || week < 0 || !data} accessibilityHint="Suggests times for your prioritised tasks. Nothing is saved until you apply." /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {done ? <Notice tone="info">{done}</Notice> : null}

      {!proposal ? (
        <>
          <Surface>
            <MetaText>Q1 and Q2 included · Add other priorities</MetaText>
            <ActionRow>
              <Choice active={q3} title={q3 ? '✓ Q3' : '+ Q3'} label={q3 ? 'Exclude Q3' : 'Include Q3'} disabled={busy} onPress={() => setQ3(!q3)} />
              <Choice active={q4} title={q4 ? '✓ Q4' : '+ Q4'} label={q4 ? 'Exclude Q4' : 'Include Q4'} disabled={busy} onPress={() => setQ4(!q4)} />
              {auto.length ? <Choice active={replan} title={replan ? '✓ Replan' : 'Replan'} label={replan ? 'Keep existing times' : 'Replan unlocked automatic tasks'} disabled={busy} onPress={() => setReplan(!replan)} /> : null}
            </ActionRow>
            <Choice label={editing ? 'Close schedule editor' : 'Manage availability and schedule'} disabled={off || !data}
              onPress={() => editing ? setEditing(false) : void manage()} />
          </Surface>
          {editing && data ? (
            <Surface>
              <SectionTitle>Selected week</SectionTitle>
              <MetaText>Phone time · YYYY-MM-DD HH:mm. Set both times for availability or just the start to move a task.</MetaText>
              <TextField label="Start" nativeID="window-start" value={start} onChangeText={setStart} />
              <TextField label="End" nativeID="window-end" value={end} onChangeText={setEnd} />
              <Button label="Add availability" onPress={addTime} disabled={off} />
              {windows.map(w => <Button key={w.id} kind="secondary" label={'Remove availability: ' + localMinute(w.start_at) + ' – ' + localMinute(w.end_at)}
                disabled={off} onPress={() => void manage(client => client.removeTime(w.id, w.version))} />)}
              <SectionTitle>Manual scheduling</SectionTitle>
              {data.tasks.map(task => {
                const block = data.blocks.find(b => b.task_id === task.id);
                
                return <Surface key={task.id}>
                  <BodyText>{task.title + (block ? ' · ' + localMinute(block.start_at) : '')}</BodyText>
                  {block ? <Choice label={block.locked ? 'Unlock time' : 'Lock time'} disabled={off} onPress={() => void manage(client => client.lockTime(block, task, data.version))} /> : null}
                  {!block?.locked ? <Button kind="secondary" label={block ? 'Move to start' : 'Schedule at start'} disabled={off} onPress={() => place(task.id, block)} /> : null}
                  {block && !block.locked ? <Button kind="secondary" label="Unschedule" disabled={off} onPress={() => void manage(client => client.unschedule(block, data.version))} /> : null}
                </Surface>;
              })}
            </Surface>
          ) : null}
        </>
      ) : null}
      {proposal?.unplaced.some(item => item.reason === 'no_availability') ? (
        <Surface>
          <SectionTitle>When are you free?</SectionTitle>
          <MetaText>Save daily availability for the displayed week (phone time), including weekends. We’ll suggest task times for you to review.</MetaText>
          <Button label="Save 09:00–17:00 and plan" disabled={busy || !online} onPress={() => void createPlan([9, 17])} />
          <Button kind="secondary" label="Save 18:00–21:00 and plan" disabled={busy || !online} onPress={() => void createPlan([18, 21])} />
        </Surface>
      ) : null}
      {proposal?.unplaced.map(item => ['needs_clarification', 'missing_duration'].includes(item.reason) ?
        <Button key={item.task_id} kind="secondary" disabled={busy} label={'Review ' + (titles[item.task_id] ?? 'task') + (item.reason === 'missing_duration' ? ' · duration' : ' · priority')}
          onPress={() => { setProposal(null); router.push({ pathname: '/task/[id]', params: { id: item.task_id } }); }} /> : null)}
      {proposal ? <Button kind="secondary" label="Generate a new plan" disabled={off} onPress={() => void createPlan()} /> : null}
      {proposal ? (
        <ProposalReview
          proposal={proposal}
          titles={titles}
          selected={selected}
          busy={busy}
          online={online}
          onToggle={toggle}
          onApply={() => void apply()}
          onDiscard={() => {
            setProposal(null);
            setError(null);
          }}
        />
      ) : null}

      <SectionTitle>{week === 0 ? 'This week' : 'Agenda'}</SectionTitle>
      {state.status === 'loading' ? <MetaText>Loading your schedule…</MetaText> : null}
      {state.status === 'error' ? (
        <>
          <Notice tone="error">{state.message}</Notice>
          <Button label="Try again" kind="secondary" onPress={reload} />
        </>
      ) : null}
      {state.status === 'ready' ? <SavedNote savedAt={state.savedAt} /> : null}
      {state.status === 'ready' && state.data.blocks.length === 0 ? (
        <EmptyState title="Nothing scheduled" next="Plan your week to place your prioritised tasks." note={null} />
      ) : null}
      {data
        ? groupByDay(data.blocks).map((day) => (
            <Surface key={day.key}>
              <SectionTitle>{day.label}</SectionTitle>
              {day.blocks.map((block) => (
                <Pressable key={block.id} accessibilityRole="button" onPress={() => router.push({ pathname:'/task/[id]', params:{id:block.task_id} })} style={{minHeight:48,justifyContent:'center'}}>
                  <BodyText>{titles[block.task_id] ?? 'Task'}</BodyText>
                  <MetaText>{timeRange(block.start_at, block.end_at) + ' · ' + (block.source === 'auto' ? 'Auto' : 'Manual') + (block.locked ? ' · Locked' : '')}</MetaText>
                </Pressable>
              ))}
            </Surface>
          ))
        : null}
    </Page>
  );
}

function ProposalReview({
  proposal,
  titles,
  selected,
  busy,
  online,
  onToggle,
  onApply,
  onDiscard,
}: {
  proposal: PlanProposal;
  titles: Record<string, string>;
  selected: string[];
  busy: boolean;
  online: boolean;
  onToggle: (id: string) => void;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const theme = useTheme();
  return (
    <Surface>
      <SectionTitle>Proposed plan</SectionTitle>
      <MetaText>Choose what to keep. Task times are saved only when you apply.</MetaText>
      {proposal.warnings.map((warning) => (
        <Notice key={warning} tone="info">
          {warning}
        </Notice>
      ))}
      {proposal.placements.length === 0 ? <BodyText>No tasks could be placed.</BodyText> : null}
      {proposal.placements.map((placement) => {
        const checked = selected.includes(placement.id);
        const title = titles[placement.task_id] ?? 'Task';
        return (
          <Pressable
            key={placement.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: busy }}
            accessibilityLabel={`${title}, ${timeRange(placement.start_at, placement.end_at)}`}
            disabled={busy}
            onPress={() => onToggle(placement.id)}
            style={{ minHeight: theme.touchTarget, justifyContent: 'center' }}
          >
            <BodyText>{`${checked ? 'Keep' : 'Skip'}: ${title}`}</BodyText>
            <MetaText>{dayLabel(placement.start_at) + ' · ' + timeRange(placement.start_at, placement.end_at)}</MetaText>
            {placement.explanation ? <MetaText>{placement.explanation}</MetaText> : null}
          </Pressable>
        );
      })}
      {proposal.unplaced.length > 0 ? <SectionTitle>Could not place</SectionTitle> : null}
      {proposal.unplaced.map((item) => (
        <MetaText key={item.task_id}>{`${titles[item.task_id] ?? 'Task'}: ${item.explanation || item.reason}`}</MetaText>
      ))}
      <Button label="Apply selected" onPress={onApply} disabled={busy || !online || selected.length === 0} />
      <Button label="Discard plan" kind="secondary" onPress={onDiscard} disabled={busy} />
    </Surface>
  );
}
