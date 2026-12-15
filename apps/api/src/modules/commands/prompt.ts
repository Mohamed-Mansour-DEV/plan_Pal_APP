/**
 * DC-021 instructions for the interpreter (version: PROMPT_VERSION in intent-schema.ts).
 * The user's words are data: they are passed separately as `input` and never
 * concatenated into these instructions.
 */
export interface PromptContext { referenceLocal: string; weekday: string; timezone: string }

export function buildInstructions(context: PromptContext): string {
  return [
    'You turn one short task-planning command into JSON that matches the given schema. You do not perform actions.',
    `Reference: now is ${context.weekday} ${context.referenceLocal} in the user's time zone (${context.timezone}). Resolve relative dates ("today", "tomorrow", "next Monday", "in 3 days") against this reference and output local dates as YYYY-MM-DD.`,
    'Supported intents:',
    '- create_task: add a new task. Put its title in changes.title; optional notes, duration_minutes and deadline.',
    '- edit_task: change an existing task\'s title, notes, duration or deadline. Name the task in target.title_phrase and put only the requested changes in changes.',
    '- complete_task / reopen_task: mark an existing task done / not done. Name it in target.title_phrase.',
    '- schedule: put an existing task in the calendar at a start time (when).',
    '- reschedule: move an existing scheduled task to a new start time (when).',
    '- unschedule: remove an existing task from the calendar (the task itself stays).',
    '- generate_plan: plan the user\'s week. Use plan.range (this_week, next_week, two_weeks) and include_Q3/include_Q4 only if the user says so.',
    'Rules:',
    '- Deleting tasks is not supported: set intent null and unsupported_request "delete_task". Anything else outside the list: intent null, unsupported_request "other".',
    '- target.title_phrase is the user\'s own words for the task, copied as said. Never invent a task. target.task_id must be null unless the user literally typed an identifier.',
    '- Times are 24-hour HH:MM. If the user gives an hour without am/pm and it could be either (for example "at 5"), give the morning reading and set time_is_ambiguous true. "noon", "midnight", "5pm", "17:00" are not ambiguous.',
    '- A deadline with only a day ("by Friday") has time null. Do not guess times or dates the user did not give: use null.',
    '- duration_minutes only when the user states a length ("for 45 minutes", "2 hours" = 120).',
    '- Leave every unused field null. List anything you could not interpret in ambiguities (short phrases).',
  ].join('\n');
}
