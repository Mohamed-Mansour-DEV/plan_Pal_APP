// DC-032: the help text must match the product. Labels come from the code that renders them, and every
// command example is resolved by the real DC-021 rules, on each day of the week.
import { describe, expect, it } from 'vitest';
import { COMMAND_EXAMPLES, HELP_TOPICS, searchHelp } from '../../apps/web/src/features/help/content';
import { QUADRANT_LABELS } from '../../apps/web/src/features/matrix/model';
import { unplacedHelp } from '../../apps/web/src/features/plan/review';
import { MAX_SECONDS } from '../../apps/web/src/features/voice/audio';
import { APP_ROUTES } from '../../apps/web/src/shell/routes';
import { resolveDraft, type OwnedTask } from '../../apps/api/src/modules/commands/resolve.js';
import { HELP_INTERPRETATIONS } from '../fixtures/commands/help-examples';
import { NOW, TIMEZONE } from '../fixtures/commands/intent-fixtures';

const topic = (id: string) => HELP_TOPICS.find((item) => item.id === id)!;
const DAY = 86_400_000;

describe('help content', () => {
  it('has unique guides that link only to real pages', () => {
    expect(new Set(HELP_TOPICS.map((item) => item.id)).size).toBe(HELP_TOPICS.length);
    for (const item of HELP_TOPICS) if (item.link) expect(APP_ROUTES.map((route) => route.path)).toContain(item.link.to);
  });

  it('names the quadrants as the matrix does', () => {
    expect(topic('priorities').terms!.map((term) => term.name)).toEqual(Object.values(QUADRANT_LABELS));
  });

  it('explains every reason a task is not placed, in the words of the plan preview', () => {
    const reasons = ['missing_duration', 'needs_clarification', 'excluded_quadrant', 'no_availability', 'insufficient_contiguous_time', 'deadline_infeasible'] as const;
    const shown = reasons.map((reason) => unplacedHelp({ task_id: 't', reason, explanation: '' }, 'Q3').label.split(':')[0]);
    expect(topic('not-placed').terms!.map((term) => term.name)).toEqual(shown);
  });

  it('states the real recording limit', () => {
    expect(topic('commands').steps!.join(' ')).toContain(`up to ${MAX_SECONDS} seconds`);
  });

  it('does not present automatic priority as available', () => {
    expect(topic('ai-priority').availability).toBe('not-available');
  });

  it.each([0, 1, 2, 3, 4, 5, 6])('every command example gives a draft without a question, %i days later in the week', (days) => {
    const now = NOW + days * DAY;
    const task = (fields: Partial<OwnedTask>): OwnedTask => ({ id: '30000000-0000-4000-8000-000000000001', version: 1, title: 'Prepare slides',
      status: 'open', duration_minutes: 60, due_at: null, block: null, ...fields });
    const block = { id: '30000000-0000-4000-8000-000000000101', version: 1, start_at: new Date(now + DAY).toISOString(), end_at: new Date(now + DAY + 3_600_000).toISOString() };
    for (const { say } of COMMAND_EXAMPLES) {
      const model = HELP_INTERPRETATIONS[say];
      const tasks = model.intent === 'create_task' ? [] : [model.intent === 'reopen_task' ? task({ status: 'completed' })
        : model.intent === 'reschedule' || model.intent === 'unschedule' ? task({ block }) : task({})];
      const core = resolveDraft(model, { now, timezone: TIMEZONE, scheduleVersion: 1, tasks, text: say });
      expect([say, core.intent, core.clarification_questions, core.payload !== null]).toEqual([say, model.intent, [], true]);
    }
  });
});

describe('help search', () => {
  const ids = (query: string) => searchHelp(query).map((item) => item.id);
  it('keeps every guide for an empty search and finds words in any order, case or accent', () => {
    expect(ids('  ')).toHaveLength(HELP_TOPICS.length);
    expect(ids('ZONE time')).toContain('time-zone');
    expect(ids('märk')).toContain('commands');
  });
  it('finds nothing for a word the help does not use', () => { expect(ids('zzzz')).toEqual([]); });
});
