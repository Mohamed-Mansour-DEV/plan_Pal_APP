import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TaskFields } from '../../apps/web/src/features/tasks/TaskFields';
import { Priority } from '../../apps/web/src/features/tasks/Priority';
import { fields, prepare, questions } from '../../apps/web/src/features/tasks/model';
import type { MatrixClassification } from '../../apps/web/src/features/matrix/model';

const base = fields(undefined, 'UTC');
const task = { ...base, title: '  Report  ' };
const classification = { state: 'needs_clarification', explanation: 'Questions: How long will this take?',
  evidence_refs: ['deadline'], reason_codes: ['duration.unknown'], source: 'evidence_policy' } as MatrixClassification;

describe('task capture', () => {
  it('omits optional values on title-only capture', () => {
    expect(prepare(task, base).body).toEqual({ title: 'Report' });
  });
  it('rejects missing titles, fractional minutes and nonexistent local times', () => {
    const result = prepare({ ...base, title: ' ', duration: '15.5', deadline: '2027-03-14T02:30' }, base, 'America/New_York');
    expect(Object.keys(result.errors)).toEqual(['title', 'duration', 'deadline']);
  });
  it('labels invalid fields with linked explanations', () => {
    const html = renderToStaticMarkup(createElement(TaskFields, { values: base, errors: { duration: 'Whole minutes only' } }));
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('id="' + html.match(/aria-describedby="([^"]+)"/)?.[1] + '"');
    expect(html).toContain('Whole minutes only');
  });
  it('locks and releases only explicitly corrected dimensions', () => {
    expect(prepare({ ...task, important: 'no' }, base).priority).toEqual({ important: false, important_lock: true });
    expect(prepare({ ...task, urgent: 'auto' }, base).priority).toEqual({ urgent_lock: false });
  });
  it('shows evidence and a targeted question only for current policy results', () => {
    const html = renderToStaticMarkup(createElement(Priority, { c: classification, values: {}, errors: {}, change: () => {} }));
    expect(html).toContain('Evidence');
    expect(html).toContain('name="urgency.duration"');
    expect(questions({ ...classification, stale: true })).toEqual([]);
    expect(questions({ ...classification, explanation: 'Questions: Unknown question' })).toEqual([]);
  });
  it('preserves unchanged fields and clears a removed deadline', () => {
    const original = { ...base, title: 'Draft', deadline: '2030-03-01T09:00' };
    expect(prepare({ ...original, deadline: '' }, original, 'UTC').body).toEqual({ due_at: null });
  });
});
