// DC-032: for each command in the help page, the words the interpreter is expected to copy from it (prompt dc021-intent-2).
// Only the model step is written by hand here. The server rules that turn it into a draft are the real ones.
import type { COMMAND_EXAMPLES } from '../../../apps/web/src/features/help/content';
import type { Interpretation } from '../../../apps/api/src/modules/commands/intent-schema.js';
import { interpretation } from './intent-fixtures';

const target = { title_phrase: 'Prepare slides' };
type Sentence = (typeof COMMAND_EXAMPLES)[number]['say'];
// A Record over the sentences: a new or reworded help example does not compile until it is covered here.
export const HELP_INTERPRETATIONS: Record<Sentence, Interpretation> = {
  'Add a task to write the report tomorrow': interpretation({ intent: 'create_task', changes: { title: 'write the report', deadline: 'tomorrow' } }),
  'Add Prepare slides for 90 minutes, due in 3 days': interpretation({ intent: 'create_task', changes: { title: 'Prepare slides', duration_minutes: 90, deadline: 'due in 3 days' } }),
  'Change Prepare slides to 60 minutes': interpretation({ intent: 'edit_task', target, changes: { duration_minutes: 60 } }),
  'Schedule Prepare slides tomorrow at 14:00': interpretation({ intent: 'schedule', target, when: 'tomorrow at 14:00' }),
  'Move Prepare slides to tomorrow at 3pm': interpretation({ intent: 'reschedule', target, when: 'tomorrow at 3pm' }),
  'Unschedule Prepare slides': interpretation({ intent: 'unschedule', target }),
  'Mark Prepare slides as done': interpretation({ intent: 'complete_task', target }),
  'Reopen Prepare slides': interpretation({ intent: 'reopen_task', target }),
  'Plan my next week': interpretation({ intent: 'generate_plan', plan: { range: 'next_week' } }),
};
