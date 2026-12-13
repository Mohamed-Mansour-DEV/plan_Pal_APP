import { describe, expect, it } from 'vitest';
import {
  filterMatrix,
  isClarification,
  partitionMatrix,
  priorityState,
  QUADRANT_LABELS,
  undoPriorityBody,
  type MatrixTaskDetail,
} from '../../apps/web/src/features/matrix/model';

function detail(
  id: string,
  quadrant: MatrixTaskDetail['classification']['quadrant'],
  state: MatrixTaskDetail['classification']['state'] = 'classified',
  status: MatrixTaskDetail['task']['status'] = 'open',
): MatrixTaskDetail {
  return {
    task: { id, version: 1, title: `Task ${id}`, notes: '', duration_minutes: null, due_at: null, goal_id: null, consequence: null, list_id: 'inbox', status, classification_status: state },
    classification: {
      task_id: id,
      important: quadrant ? quadrant === 'Q1' || quadrant === 'Q2' : null,
      urgent: quadrant ? quadrant === 'Q1' || quadrant === 'Q3' : null,
      quadrant,
      state,
      source: 'manual',
      explanation: '',
      reason_codes: [],
      evidence_refs: [],
      policy_version: null,
      model_id: null,
      classified_at: state === 'classified' ? '2026-12-08T10:00:00Z' : null,
      important_lock: state === 'classified',
      urgent_lock: state === 'classified',
      stale: false,
      evidence: null,
    },
    block: null,
  };
}

describe('DC-013 matrix grouping', () => {
  it('places each classified fixture exactly once and keeps clarification separate', () => {
    const items = [
      detail('q1', 'Q1'),
      detail('q2', 'Q2'),
      detail('q3', 'Q3'),
      detail('q4', 'Q4'),
      detail('unknown', null, 'needs_clarification'),
    ];
    const partition = partitionMatrix(items);
    expect(partition.quadrants.Q1).toHaveLength(1);
    expect(partition.quadrants.Q2).toHaveLength(1);
    expect(partition.quadrants.Q3).toHaveLength(1);
    expect(partition.quadrants.Q4).toHaveLength(1);
    expect(partition.clarification.map((item) => item.task.id)).toEqual(['unknown']);
  });

  it('never treats an unknown priority as Q4', () => {
    const unknown = detail('unknown', null, 'manual_required');
    expect(isClarification(unknown)).toBe(true);
    expect(partitionMatrix([unknown]).quadrants.Q4).toEqual([]);
  });

  it('filters by status, quadrant and search text', () => {
    const items = [
      detail('q1', 'Q1', 'classified', 'open'),
      detail('q2', 'Q2', 'classified', 'completed'),
      detail('unknown', null, 'needs_clarification', 'open'),
    ];
    expect(filterMatrix(items, 'open', 'all', '').map((item) => item.task.id)).toEqual(['q1', 'unknown']);
    expect(filterMatrix(items, 'all', 'Q2', '').map((item) => item.task.id)).toEqual(['q2']);
    expect(filterMatrix(items, 'all', 'all', 'unknown')).toEqual([items[2]]);
  });

  it('uses text labels for every quadrant', () => {
    expect(QUADRANT_LABELS).toEqual({
      Q1: 'Q1 Do first',
      Q2: 'Q2 Schedule',
      Q3: 'Q3 Handle quickly',
      Q4: 'Q4 Consider later',
    });
  });
});

describe('DC-013 undo restores the previous lock state', () => {
  it('re-sets what the user had locked, per dimension', () => {
    expect(undoPriorityBody({ important: true, urgent: false, important_lock: true, urgent_lock: true }))
      .toEqual({ important: true, urgent: false });
  });

  it('returns an automatic result to automatic instead of locking it', () => {
    expect(undoPriorityBody({ important: true, urgent: true, important_lock: false, urgent_lock: false }))
      .toEqual({ important_lock: false, urgent_lock: false });
  });

  it('handles one locked and one automatic dimension', () => {
    expect(undoPriorityBody({ important: false, urgent: true, important_lock: true, urgent_lock: false }))
      .toEqual({ important: false, urgent_lock: false });
  });

  it('puts an unprioritised task back to automatic, never to a guessed value', () => {
    expect(undoPriorityBody({ important: null, urgent: null, important_lock: false, urgent_lock: false }))
      .toEqual({ important_lock: false, urgent_lock: false });
    // A lock without a value cannot be re-set; it is released.
    expect(undoPriorityBody({ important: null, urgent: null, important_lock: true, urgent_lock: true }))
      .toEqual({ important_lock: false, urgent_lock: false });
  });

  it('never sends a value together with a release for the same dimension', () => {
    for (const important_lock of [true, false]) for (const urgent_lock of [true, false]) {
      for (const important of [true, false, null]) for (const urgent of [true, false, null]) {
        const body = undoPriorityBody({ important, urgent, important_lock, urgent_lock });
        expect('important' in body && 'important_lock' in body).toBe(false);
        expect('urgent' in body && 'urgent_lock' in body).toBe(false);
      }
    }
  });

  it('reads the state from a task detail', () => {
    expect(priorityState(detail('q2', 'Q2').classification)).toEqual({
      important: true, urgent: false, important_lock: true, urgent_lock: true,
    });
  });
});
