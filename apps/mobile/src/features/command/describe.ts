import type { CommandDraft, CommandResult } from '../api/types';

const INTENT_LABELS: Record<string, string> = {
  create_task: 'Add a task',
  edit_task: 'Change a task',
  complete_task: 'Mark a task complete',
  reopen_task: 'Reopen a task',
  schedule: 'Schedule a task',
  reschedule: 'Move a scheduled block',
  unschedule: 'Remove a scheduled block',
  generate_plan: 'Suggest a plan',
};

const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  notes: 'Notes',
  duration_minutes: 'Duration (minutes)',
  due_at: 'Due',
  status: 'Status',
  start_at: 'Starts',
  end_at: 'Ends',
  from: 'From',
  to: 'To',
};

export function intentLabel(intent: CommandDraft['intent']): string {
  return intent ? (INTENT_LABELS[intent] ?? 'Change') : 'Not understood yet';
}

function show(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || typeof value === 'string') {
    const text = key.endsWith('_at') || key === 'from' || key === 'to' ? new Date(String(value)).toLocaleString() : String(value);
    return `${FIELD_LABELS[key] ?? key}: ${text}`;
  }
  return null;
}

/** Plain lines describing what confirming would do. Ids and versions are never shown. */
export function describePayload(draft: CommandDraft): string[] {
  const payload = draft.payload;
  if (!payload) return [];
  const source =
    draft.intent === 'edit_task' && typeof payload['changes'] === 'object' && payload['changes'] !== null
      ? (payload['changes'] as Record<string, unknown>)
      : payload;
  return Object.entries(source)
    .filter(([key]) => key in FIELD_LABELS)
    .map(([key, value]) => show(key, value))
    .filter((line): line is string => line !== null);
}

export function resultMessage(result: CommandResult): string {
  switch (result.kind) {
    case 'task':
      return result.value.status === 'completed' ? `Completed: ${result.value.title}` : `Saved: ${result.value.title}`;
    case 'block':
      return `Scheduled for ${new Date(result.value.start_at).toLocaleString()}.`;
    case 'plan':
      return 'A plan was suggested. Open the Plan tab and choose Plan my week to review it.';
    case 'unscheduled':
      return 'Removed from your schedule.';
    default:
      return 'Done.';
  }
}
