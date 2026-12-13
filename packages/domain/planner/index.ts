export type Interval = { start_at: string; end_at: string };
export type Block = Interval & {
  id: string; owner_id: string; version: number; task_id: string; source: 'auto' | 'manual'; locked: boolean;
};
export type Task = {
  id: string; created_at: string; duration_minutes: number | null; due_at: string | null;
  quadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null;
};
export type Options = { include_Q3?: boolean; include_Q4?: boolean; replan_task_ids?: string[] };
type Input = Options & {
  from: string; to: string; now: string; gapMinutes: number;
  tasks: readonly Task[]; availability: readonly Interval[]; blocks: readonly Block[];
};

const reasons = {
  needs_clarification: 'Review the task priority to obtain a current classification.',
  missing_duration: 'Add a duration to this task.',
  excluded_quadrant: 'Include this quadrant to plan this task.',
  no_availability: 'Add availability in the remaining date range.',
  insufficient_contiguous_time: 'Extend a window or free a longer uninterrupted slot.',
  deadline_infeasible: 'Free time before the deadline or review the due date.',
};
type Placement = Interval & { id: string; task_id: string; explanation: string };
type Unplaced = { task_id: string; reason: keyof typeof reasons; explanation: string };

// UTC strings from DC-002 have zero to six fractional digits. Keep PostgreSQL precision.
const minute = 60_000_000n;
function instant(value: string) {
  const [second, fraction = ''] = value.slice(0,-1).split('.');
  return BigInt(Date.parse(second + 'Z')) * 1000n + BigInt(fraction.padEnd(6,'0'));
}
function utc(value: bigint) {
  const fraction = (value % 1_000_000n + 1_000_000n) % 1_000_000n;
  return new Date(Number((value - fraction) / 1000n)).toISOString().slice(0,19)
    + '.' + String(fraction).padStart(6,'0') + 'Z';
}
const compare = <T extends string | bigint>(a: T,b: T) => a < b ? -1 : a > b ? 1 : 0;
const span = (i: Interval) => ({ start: instant(i.start_at), end: instant(i.end_at) });
type Span = ReturnType<typeof span>;
type Busy = Span & { taskId: string };

// Each window resets the gap. Within it, reserve space on both sides of every
// saved or newly proposed block, even when the requested range clips the window.
function firstFit(windows: Span[], busy: Busy[], floor: bigint, ceiling: bigint,
  taskId: string, duration: bigint, gap: bigint) {
  for (const window of windows) {
    let start = floor > window.start ? floor : window.start;
    const end = ceiling < window.end ? ceiling : window.end;
    for (const block of busy) {
      if (block.start >= window.end || start + duration > end) break;
      if (block.taskId === taskId || block.end <= window.start) continue;
      if (start + duration + gap <= block.start) break;
      if (block.end + gap > start) start = block.end + gap;
    }
    if (start + duration <= end) return start;
  }
  return null;
}

export function plan(input: Input) {
  const floor = [instant(input.now),instant(input.from)].reduce((a,b) => a > b ? a : b);
  const ceiling = instant(input.to);
  const windows = input.availability.map(span).filter(w => w.end > floor && w.start < ceiling && floor < ceiling)
    .sort((a,b) => compare(a.start,b.start));
  const blocks = input.blocks.slice().sort((a,b) => compare(instant(a.start_at),instant(b.start_at)));
  const saved = new Map(blocks.map(b => [b.task_id,b]));
  const busy = blocks.map(b => ({ ...span(b), taskId: b.task_id }));
  const selected = new Set(input.replan_task_ids);
  const placements: Placement[] = [], unplaced: Unplaced[] = [], warnings: string[] = [];
  const tasks = input.tasks.map(t => ({ ...t, due: t.due_at ? instant(t.due_at) : null, created: instant(t.created_at) }))
    .sort((a,b) => compare(a.quadrant ?? 'Z',b.quadrant ?? 'Z')
      || (a.due === null ? Number(b.due !== null) : b.due === null ? -1 : compare(a.due,b.due))
      || compare(a.created,b.created) || compare(a.id,b.id));

  for (const task of tasks) {
    const task_id = task.id;
    const old = saved.get(task_id);
    if (old && !selected.has(task_id)) continue;
    if (old && (old.locked || old.source === 'manual')) {
      warnings.push('Kept locked or manual block ' + old.id + ' for task ' + task_id + '.');
      continue;
    }
    const exclude = (reason: keyof typeof reasons) =>
      unplaced.push({ task_id, reason, explanation: reasons[reason] });
    if (!task.quadrant) { exclude('needs_clarification'); continue; }
    if (!task.duration_minutes) { exclude('missing_duration'); continue; }
    if ((task.quadrant === 'Q3' && !input.include_Q3) || (task.quadrant === 'Q4' && !input.include_Q4)) {
      exclude('excluded_quadrant'); continue;
    }
    if (!windows.length) { exclude('no_availability'); continue; }
    const duration = BigInt(task.duration_minutes) * minute;
    const start = firstFit(windows,busy,floor,ceiling,task_id,duration,BigInt(input.gapMinutes) * minute);
    if (start === null) { exclude('insufficient_contiguous_time'); continue; }
    const end = start + duration;
    if (task.due !== null && end > task.due) { exclude('deadline_infeasible'); continue; }
    if (old && instant(old.start_at) === start && instant(old.end_at) === end) continue;
    // A task UUID is a stable placement ID within a proposal (one block per task).
    placements.push({ id: task_id, task_id, start_at: utc(start), end_at: utc(end),
      explanation: task.quadrant + ': earliest available ' + task.duration_minutes + '-minute slot'
        + (task.due === null ? '.' : ' within the deadline.') });
    if (old) warnings.push('Replace block ' + old.id + ' for task ' + task_id + ' only if selected.');
    // Keep the original occupied for all other tasks in case this move is deselected.
    busy.push({ start,end,taskId: task_id });
    busy.sort((a,b) => compare(a.start,b.start));
  }
  const moved = new Set(placements.map(p => p.task_id));
  return { placements, unchanged_blocks: blocks.filter(b => !moved.has(b.task_id)), unplaced, warnings };
}
