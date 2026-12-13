import type { MatrixClassification } from './model';

type LabelInput = Pick<MatrixClassification, 'source' | 'state' | 'important_lock' | 'urgent_lock'>;

/**
 * Prefix for the explanation shown next to a task, or null when there is nothing to show.
 * DC-011 keeps source = evidence_policy while only ONE dimension is locked by the user,
 * so such a quadrant is partly the user's and must not be called a paid/AI assignment.
 */
export function explanationLabel(c: LabelInput): string | null {
  if (c.source !== 'evidence_policy') return null;
  if (c.state === 'failed') return 'Automated classification failed';
  if (c.state !== 'classified') return 'Classification note';
  return c.important_lock || c.urgent_lock ? 'Partly set by you' : 'Paid contextual assignment';
}

/** Value for the "Priority source" row of the task detail. */
export function sourceLabel(c: LabelInput): string {
  if (c.source === 'manual') return 'Manual';
  if (c.source === 'evidence_policy') {
    if (c.state === 'failed') return 'Automated classification failed';
    if (c.state !== 'classified') return 'Contextual classification';
    return c.important_lock || c.urgent_lock ? 'Partly set by you' : 'Paid contextual assignment';
  }
  return 'Not assigned';
}
