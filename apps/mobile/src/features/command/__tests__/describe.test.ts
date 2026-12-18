import type { CommandDraft, CommandResult } from '../../api/types';
import { describePayload, intentLabel, resultMessage } from '../describe';

const base: CommandDraft = { id: 'c', version: 1, intent: 'create_task', payload: null, candidates: [], clarification_questions: [], expires_at: '' };

describe('command descriptions', () => {
  it('names each intent in plain words', () => {
    expect(intentLabel('complete_task')).toBe('Mark a task complete');
    expect(intentLabel(null)).toBe('Not understood yet');
  });

  it('shows only readable fields, never ids or versions', () => {
    const lines = describePayload({ ...base, payload: { title: 'Pay rent', duration_minutes: 30, list_id: 'secret-id' } });
    expect(lines).toEqual(['Title: Pay rent', 'Duration (minutes): 30']);
  });

  it('shows the changes of an edit', () => {
    const lines = describePayload({ ...base, intent: 'edit_task', payload: { task_id: 'x', expected_task_version: 2, changes: { notes: 'Bring ID' } } });
    expect(lines).toEqual(['Notes: Bring ID']);
  });

  it('describes every result kind', () => {
    const task = { id: 't', title: 'Pay rent', status: 'completed' } as never;
    expect(resultMessage({ kind: 'task', value: task } as CommandResult)).toBe('Completed: Pay rent');
    expect(resultMessage({ kind: 'unscheduled', task_id: 't' })).toBe('Removed from your schedule.');
    expect(resultMessage({ kind: 'plan', value: {} as never })).toMatch(/Plan tab/);
    expect(resultMessage({ kind: 'block', value: { start_at: '2026-12-17T09:00:00Z' } as never })).toMatch(/^Scheduled for/);
  });
});
