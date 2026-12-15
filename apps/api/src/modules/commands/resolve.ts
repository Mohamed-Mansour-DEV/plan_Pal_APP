/**
 * DC-021: turn a validated interpretation into a command draft.
 *
 * Pure and deterministic: no database, no clock, no provider. The caller passes
 * a snapshot of the owner's own tasks and the server's reference time. Rules:
 *  - targets come only from the owner's tasks; a model-supplied id that is not
 *    one of them is discarded (never copied into the draft);
 *  - two or more equally good matches -> candidates + a selection question;
 *  - every instant is computed here from a local date/time in the profile
 *    time zone; unclear AM/PM, a skipped or repeated local time, a missing time
 *    or a time in the past -> a question, never a guess;
 *  - nothing here writes anything.
 */
import type { Intent, Interpretation, LocalMoment } from './intent-schema.js';
import { addDays, localDate, localToUtc, mondayOf, weekBounds } from './local-time.js';

export interface OwnedTask {
  id: string; version: number; title: string; status: 'open' | 'completed';
  duration_minutes: number | null; due_at: string | null;
  block: { id: string; version: number; start_at: string; end_at: string } | null;
}
export interface ResolveContext { now: number; timezone: string; scheduleVersion: number; tasks: readonly OwnedTask[] }
export interface Candidate { task_id: string; title: string; version: number }
export interface Question { id: string; question: string }
export interface DraftCore {
  intent: Intent | null;
  payload: Record<string, unknown> | null;
  candidates: Candidate[];
  clarification_questions: Question[];
  /** For logs/tests only, never returned to the client. */
  diagnostics: { rejected_model_task_id: boolean; converted_from?: Intent };
}

const MAX_CANDIDATES = 10;
const MINUTE = 60_000;
const SUPPORTED = 'I can add, edit, complete or reopen a task, schedule, move or unschedule it, or plan your week.';

const normalize = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (text: string) => normalize(text).split(' ').filter((w) => w.length > 0 && !['the', 'a', 'an', 'my', 'task'].includes(w));
const quote = (text: string) => `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`;

const ask = (id: string, question: string): Question => ({ id, question });
const asCandidates = (tasks: readonly OwnedTask[]) => [...tasks]
  .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
  .slice(0, MAX_CANDIDATES)
  .map((t) => ({ task_id: t.id, title: t.title, version: t.version }));

type TargetFilter = (task: OwnedTask) => boolean;
type TargetResult =
  | { kind: 'task'; task: OwnedTask }
  | { kind: 'choose'; candidates: Candidate[]; question: Question }
  | { kind: 'ask'; question: Question };

/** Best matches for the user's words: exact title first, then titles containing every word, then any overlap. */
function match(phrase: string, tasks: readonly OwnedTask[]): OwnedTask[] {
  const wanted = normalize(phrase);
  if (!wanted) return [];
  const exact = tasks.filter((t) => normalize(t.title) === wanted);
  if (exact.length) return exact;
  const needed = words(phrase);
  if (!needed.length) return [];
  const all = tasks.filter((t) => { const have = new Set(words(t.title)); return needed.every((w) => have.has(w)); });
  if (all.length) return all;
  return tasks.filter((t) => normalize(t.title).includes(wanted) || (wanted.includes(normalize(t.title)) && words(t.title).length > 0));
}

function resolveTarget(interpretation: Interpretation, tasks: readonly OwnedTask[], fits: TargetFilter, unfitMessage: (t: OwnedTask) => string, diagnostics: DraftCore['diagnostics']): TargetResult {
  const modelId = interpretation.target.task_id;
  if (modelId !== null) {
    const owned = tasks.find((t) => t.id === modelId.toLowerCase());
    if (owned && fits(owned)) return { kind: 'task', task: owned };
    diagnostics.rejected_model_task_id = !owned; // an id that is not the owner's is never used or echoed
    if (owned) return { kind: 'ask', question: ask('task', unfitMessage(owned)) };
  }
  const phrase = interpretation.target.title_phrase?.trim() ?? '';
  if (!phrase) return { kind: 'ask', question: ask('task', 'Which task do you mean?') };
  const found = match(phrase, tasks.filter(fits));
  if (found.length === 1) return { kind: 'task', task: found[0]! };
  if (found.length > 1) {
    const same = found.every((t) => normalize(t.title) === normalize(found[0]!.title));
    return { kind: 'choose', candidates: asCandidates(found), question: ask('task', same
      ? `You have ${found.length} tasks called ${quote(found[0]!.title)}. Which one do you mean?`
      : `Several tasks match ${quote(phrase)}. Which one do you mean?`) };
  }
  const elsewhere = match(phrase, tasks.filter((t) => !fits(t)));
  if (elsewhere.length === 1) return { kind: 'ask', question: ask('task', unfitMessage(elsewhere[0]!)) };
  return { kind: 'ask', question: ask('task', `I couldn't find a task matching ${quote(phrase)}. Which task do you mean?`) };
}

type Instant = { ok: true; value: string } | { ok: false; question: Question };

/** A start time: needs a time; a missing date means today. */
function startInstant(moment: LocalMoment | null, context: ResolveContext): Instant {
  if (!moment || (moment.date === null && moment.time === null)) return { ok: false, question: ask('when', 'When should it happen? Give a day and a time.') };
  if (moment.time === null) return { ok: false, question: ask('time', 'At what time?') };
  if (moment.time_is_ambiguous) return { ok: false, question: ask('time', `Did you mean ${moment.time} or ${flip(moment.time)}?`) };
  const date = moment.date ?? localDate(context.now, context.timezone);
  return toInstant(date, moment.time, context, 'time');
}

/** A deadline: a day alone means the end of that local day (team rule DC-009/DC-011). */
function deadlineInstant(moment: LocalMoment, context: ResolveContext): Instant {
  if (moment.date === null) return { ok: false, question: ask('deadline', 'Which day is the deadline?') };
  if (moment.time === null) {
    const end = localToUtc(`${moment.date}T23:59`, context.timezone);
    if (end.ok) return { ok: true, value: new Date(Date.parse(end.value) + 59_000).toISOString() };
    return { ok: false, question: ask('deadline', 'That deadline day could not be read. Which day do you mean?') };
  }
  if (moment.time_is_ambiguous) return { ok: false, question: ask('deadline', `Is the deadline at ${moment.time} or ${flip(moment.time)}?`) };
  return toInstant(moment.date, moment.time, context, 'deadline');
}

function toInstant(date: string, time: string, context: ResolveContext, id: string): Instant {
  if (!isRealDate(date)) return { ok: false, question: ask(id, 'That date could not be read. Which day do you mean?') };
  const result = localToUtc(`${date}T${time}`, context.timezone);
  if (result.ok) return result;
  if (result.error === 'nonexistent') return { ok: false, question: ask(id, `${time} does not exist on ${date} because the clock changes. Choose another time.`) };
  if (result.error === 'ambiguous') return { ok: false, question: ask(id, `${time} happens twice on ${date} because the clock changes. Choose a time outside the repeated hour.`) };
  return { ok: false, question: ask(id, 'That time could not be read. When do you mean?') };
}

const isRealDate = (date: string) => { const t = Date.parse(`${date}T00:00:00Z`); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date; };
const flip = (time: string) => { const [h, m] = time.split(':').map(Number) as [number, number]; return `${String((h + 12) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
const addMinutes = (instant: string, minutes: number) => new Date(Date.parse(instant) + minutes * MINUTE).toISOString();

function draft(intent: Intent | null, payload: Record<string, unknown> | null, questions: Question[], candidates: Candidate[], diagnostics: DraftCore['diagnostics']): DraftCore {
  // DC-002: a draft without a payload must ask at least one question.
  const clarification_questions = payload === null && questions.length === 0 ? [ask('intent', `I couldn't tell what to do. ${SUPPORTED}`)] : questions;
  return { intent, payload, candidates, clarification_questions, diagnostics };
}

const TITLE_MAX = 120;
function cleanTitle(raw: string | null): { title: string; overflow: string | null } | null {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length <= TITLE_MAX) return { title: text, overflow: null };
  const cut = text.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return { title: `${(space > 60 ? cut.slice(0, space) : cut).trim()}…`, overflow: text };
}

/** The editable task fields the user asked to set (title, notes, duration, deadline). */
function fieldChanges(interpretation: Interpretation, context: ResolveContext, questions: Question[]) {
  const changes: Record<string, unknown> = {};
  const { title, notes, duration_minutes, deadline } = interpretation.changes;
  const cleaned = cleanTitle(title);
  if (cleaned) {
    changes.title = cleaned.title;
    if (cleaned.overflow && notes === null) changes.notes = cleaned.overflow.slice(0, 2000);
  }
  if (notes !== null) changes.notes = notes.trim().slice(0, 2000);
  if (duration_minutes !== null) {
    if (duration_minutes >= 15 && duration_minutes <= 480) changes.duration_minutes = duration_minutes;
    else questions.push(ask('duration', 'A task can last from 15 minutes to 8 hours. How long should it take?'));
  }
  if (deadline !== null) {
    const due = deadlineInstant(deadline, context);
    if (due.ok) changes.due_at = due.value; else questions.push(due.question);
  }
  return changes;
}

export function resolveDraft(interpretation: Interpretation, context: ResolveContext): DraftCore {
  const diagnostics: DraftCore['diagnostics'] = { rejected_model_task_id: false };
  const tasks = context.tasks;
  let intent = interpretation.intent;

  if (intent === null) {
    return draft(null, null, [interpretation.unsupported_request === 'delete_task'
      ? ask('intent', `Deleting isn't available by command, to avoid removing the wrong task. Open the task to delete it. ${SUPPORTED}`)
      : ask('intent', `I couldn't tell what to do. ${SUPPORTED}`)], [], diagnostics);
  }

  if (intent === 'create_task') {
    const questions: Question[] = [];
    const changes = fieldChanges(interpretation, context, questions);
    if (typeof changes.title !== 'string') return draft(intent, null, [ask('title', 'What should the new task be called?'), ...questions], [], diagnostics);
    // A deadline that could not be resolved must not be dropped silently.
    if (questions.some((q) => q.id === 'deadline')) return draft(intent, null, questions, [], diagnostics);
    return draft(intent, changes, questions, [], diagnostics);
  }

  if (intent === 'generate_plan') {
    const today = localDate(context.now, context.timezone);
    const monday = mondayOf(today);
    const thisWeek = weekBounds(monday, context.timezone);
    const nextWeek = weekBounds(addDays(monday, 7), context.timezone);
    const range = interpretation.plan.range ?? 'this_week';
    const bounds = range === 'next_week' ? nextWeek : range === 'two_weeks' ? { from: thisWeek.from, to: nextWeek.to } : thisWeek;
    const payload: Record<string, unknown> = { ...bounds };
    if (interpretation.plan.include_Q3 !== null) payload.include_Q3 = interpretation.plan.include_Q3;
    if (interpretation.plan.include_Q4 !== null) payload.include_Q4 = interpretation.plan.include_Q4;
    return draft(intent, payload, [], [], diagnostics);
  }

  // Intents that act on one existing task. A schedule request for an already scheduled task is a move, and vice versa.
  const filters: Record<'edit_task' | 'complete_task' | 'reopen_task' | 'schedule' | 'reschedule' | 'unschedule', [TargetFilter, (t: OwnedTask) => string]> = {
    edit_task: [() => true, () => ''],
    complete_task: [(t) => t.status === 'open', (t) => `${quote(t.title)} is already completed.`],
    reopen_task: [(t) => t.status === 'completed', (t) => `${quote(t.title)} is not completed.`],
    schedule: [(t) => t.status === 'open', (t) => `${quote(t.title)} is completed. Reopen it before scheduling it.`],
    reschedule: [(t) => t.status === 'open', (t) => `${quote(t.title)} is completed. Reopen it before moving it.`],
    unschedule: [(t) => t.block !== null, (t) => `${quote(t.title)} is not scheduled.`],
  };
  const [fits, unfit] = filters[intent];
  const target = resolveTarget(interpretation, tasks, fits, unfit, diagnostics);
  if (target.kind === 'choose') return draft(intent, null, [target.question], target.candidates, diagnostics);
  if (target.kind === 'ask') return draft(intent, null, [target.question], [], diagnostics);
  const task = target.task;

  if (intent === 'edit_task') {
    const questions: Question[] = [];
    const changes = fieldChanges(interpretation, context, questions);
    if (Object.keys(changes).length === 0) return draft(intent, null, questions.length ? questions : [ask('changes', `What should change on ${quote(task.title)}: the title, notes, duration or deadline?`)], [], diagnostics);
    if (questions.some((q) => q.id === 'deadline')) return draft(intent, null, questions, [], diagnostics);
    return draft(intent, { task_id: task.id, expected_task_version: task.version, changes }, questions, [], diagnostics);
  }

  if (intent === 'complete_task' || intent === 'reopen_task') {
    return draft(intent, { task_id: task.id, expected_task_version: task.version }, [], [], diagnostics);
  }

  if (intent === 'unschedule') {
    const block = task.block!;
    return draft(intent, { block_id: block.id, expected_block_version: block.version, expected_schedule_version: context.scheduleVersion }, [], [], diagnostics);
  }

  // schedule / reschedule
  if (intent === 'schedule' && task.block) { diagnostics.converted_from = 'schedule'; intent = 'reschedule'; }
  else if (intent === 'reschedule' && !task.block) { diagnostics.converted_from = 'reschedule'; intent = 'schedule'; }
  const start = startInstant(interpretation.when, context);
  if (!start.ok) return draft(intent, null, [start.question], [], diagnostics);
  if (Date.parse(start.value) < context.now) return draft(intent, null, [ask('when', 'That time has already passed. Choose a later time.')], [], diagnostics);
  const minutes = task.block ? Math.round((Date.parse(task.block.end_at) - Date.parse(task.block.start_at)) / MINUTE) : task.duration_minutes;
  if (minutes === null) return draft(intent, null, [ask('duration', `${quote(task.title)} has no duration yet. Set how long it takes on the task first, then schedule it.`)], [], diagnostics);
  const end = addMinutes(start.value, minutes);
  const questions: Question[] = [];
  if (task.due_at && Date.parse(end) > Date.parse(task.due_at)) {
    questions.push(ask('late', `This ends after the deadline of ${quote(task.title)}. Confirm only if that is what you want.`));
  }
  const payload = intent === 'schedule'
    ? { task_id: task.id, start_at: start.value, end_at: end, expected_task_version: task.version, expected_schedule_version: context.scheduleVersion }
    : { block_id: task.block!.id, start_at: start.value, end_at: end, expected_block_version: task.block!.version, expected_task_version: task.version, expected_schedule_version: context.scheduleVersion };
  return draft(intent, payload, questions, [], diagnostics);
}
