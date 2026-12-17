// DC-032 help content. Every step names the label the app really shows, and tests/e2e/help-live.spec.ts follows the
// guides on the real API, so a renamed control or a changed rule fails a test instead of leaving wrong help behind.
export type Availability = 'free' | 'paid' | 'not-available';
export interface HelpExample { say: string; does: string }
export interface HelpTopic {
  id: string;
  title: string;
  availability: Availability;
  intro: string;
  steps?: readonly string[];
  terms?: readonly { name: string; text: string }[];
  examples?: readonly HelpExample[];
  notes?: readonly string[];
  link?: { to: string; label: string };
}

export const AVAILABILITY_LABELS: Record<Availability, string> = { free: 'Free', paid: 'Paid feature', 'not-available': 'Not available yet' };

/** Commands the app supports. tests/foundation/help-content.test.ts resolves each one with the real command rules. */
export const COMMAND_EXAMPLES = [
  { say: 'Add a task to write the report tomorrow', does: 'Creates the task with tomorrow as its deadline.' },
  { say: 'Add Prepare slides for 90 minutes, due in 3 days', does: 'Creates the task with a duration and a deadline.' },
  { say: 'Change Prepare slides to 60 minutes', does: 'Changes the duration of that task.' },
  { say: 'Schedule Prepare slides tomorrow at 14:00', does: 'Puts the task in your schedule. The task needs a duration and the time must be inside your availability.' },
  { say: 'Move Prepare slides to tomorrow at 3pm', does: 'Moves the block to the new time.' },
  { say: 'Unschedule Prepare slides', does: 'Removes the block. The task stays in your list.' },
  { say: 'Mark Prepare slides as done', does: 'Completes the task.' },
  { say: 'Reopen Prepare slides', does: 'Makes a completed task open again.' },
  { say: 'Plan my next week', does: 'Prepares a plan to review. You still choose what to apply.' },
] as const satisfies readonly HelpExample[];

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: 'getting-started', title: 'Getting started', availability: 'free',
    intro: 'Plan your first week in five steps. Everything here is free.',
    steps: [
      'Open your planning profile and check the time zone. New accounts start in UTC, and every time in the app uses this setting.',
      'Choose "Add task". Give it a title and a duration. A task without a duration cannot be scheduled.',
      'Open Matrix and use "Move to" to put the task in a quadrant.',
      'Open Schedule (the "Plan" tab on a phone) and add the hours you can work under "Availability".',
      'Choose "Build schedule", then "Generate plan". Check the preview and apply the changes you want.',
    ],
    link: { to: '/account', label: 'Open planning profile' },
  },
  {
    id: 'add-a-task', title: 'Add and edit a task', availability: 'free',
    intro: 'Only the title is required. The other details help you plan.',
    steps: [
      'Choose "Add task" and type a title.',
      'Set "Duration (minutes)" between 15 and 480 (8 hours).',
      'Add a deadline, a list or a goal if you need one, then choose "Add task".',
      'To change a task later, choose it in Tasks, edit it and choose "Save changes".',
    ],
    notes: [
      'Tick the box next to a task to complete it. "Undo" brings it back.',
      'Deleting a task is not available yet. Complete it instead.',
    ],
    link: { to: '/tasks', label: 'Open tasks' },
  },
  {
    id: 'priorities', title: 'Priorities and the matrix', availability: 'free',
    intro: 'Ask two questions about each task: is it important, and is it urgent? The answers decide the quadrant.',
    terms: [
      { name: 'Q1 Do first', text: 'Important and urgent. Example: an assignment that is due tomorrow.' },
      { name: 'Q2 Schedule', text: 'Important, not urgent. Example: revision for an exam next month.' },
      { name: 'Q3 Handle quickly', text: 'Urgent, not important. Example: a reply someone needs today.' },
      { name: 'Q4 Consider later', text: 'Not important and not urgent. Example: sorting old notes.' },
    ],
    steps: [
      'Open Matrix and find the task. New tasks are under "Needs clarification".',
      'Choose a quadrant in "Move to". "Undo" restores the earlier priority.',
      'You can also edit the task and answer "Important" and "Urgent" there. "Yes · Lock" and "No · Lock" keep your answer.',
    ],
    notes: ['"Needs clarification" means the task has no priority yet. It is not an error.'],
    link: { to: '/matrix', label: 'Open matrix' },
  },
  {
    id: 'schedule', title: 'Schedule a task yourself', availability: 'free',
    intro: 'First say when you can work. Then give each task a start time.',
    steps: [
      'Open Schedule (the "Plan" tab on a phone). Under "Availability" choose the date, "From" and "To", then "Add availability".',
      'Under "Unscheduled tasks" choose "Schedule". If you see "Set duration", give the task a duration first.',
      'Choose a date and a start time, then "Add block". The end time follows from the duration.',
      'Use "Move" to change the time, or "Unschedule" to remove the block and keep the task.',
    ],
    notes: [
      'A block must fit inside one availability window and cannot overlap another block.',
      'If a block ends after the deadline, the app asks you to confirm it with "Schedule it anyway".',
    ],
    link: { to: '/schedule', label: 'Open schedule' },
  },
  {
    id: 'plan', title: 'Let the app suggest a plan', availability: 'free',
    intro: 'The app finds free time for your tasks and shows a preview. Nothing is saved until you apply it.',
    steps: [
      'Open Schedule and choose "Build schedule".',
      'Choose the range: the rest of this week, next week, or both.',
      'Q1 and Q2 tasks are always included. Tick Q3 or Q4 if you want them too.',
      'Choose "Generate plan" and read the proposed changes.',
      'Clear the tasks you do not want, then choose "Apply selected". The button shows how many are selected.',
    ],
    terms: [
      { name: 'How the order is chosen', text: 'Q1 goes first, then Q2, Q3 and Q4. In the same quadrant the earliest deadline goes first. Each task gets the earliest free slot that is long enough.' },
      { name: 'Earliest available 30-minute slot', text: 'The first free time in your availability where the whole task fits, with your gap between tasks.' },
    ],
    notes: [
      'A preview expires after 10 minutes. If your tasks or schedule changed, generate a new plan.',
      'Blocks you set yourself are never moved by a plan.',
    ],
    link: { to: '/plan', label: 'Build a plan' },
  },
  {
    id: 'not-placed', title: 'Why was a task not placed?', availability: 'free',
    intro: 'The plan preview lists these tasks under "Not placed", each with a reason and a fix.',
    terms: [
      { name: 'No duration yet', text: 'Open the task and set how long it takes.' },
      { name: 'No priority yet', text: 'Choose a quadrant in the matrix.' },
      { name: 'Left out', text: 'The task is in Q3 or Q4 and you did not include that quadrant. Include it and generate again.' },
      { name: 'No availability in this range', text: 'Add the hours you can work in Schedule.' },
      { name: 'No free slot long enough', text: 'Add a longer window, or make the task shorter.' },
      { name: 'No free slot before the deadline', text: 'Add earlier availability, or change the deadline.' },
    ],
    link: { to: '/schedule', label: 'Add availability' },
  },
  {
    id: 'commands', title: 'Type or speak a command', availability: 'paid',
    intro: 'Write or say what you want in one sentence. You check it before anything is saved.',
    steps: [
      'Open "Type or speak a command" from Today.',
      'Type the command, or choose "Start recording", speak for up to 30 seconds and choose "Stop and transcribe".',
      'Read the text and correct it if a word is wrong.',
      'Choose "Preview command". Check the details, and answer the question if the app asks one.',
      'Choose "Confirm" to save. "Cancel" leaves everything as it was.',
    ],
    examples: COMMAND_EXAMPLES,
    notes: [
      'Use am, pm or 24-hour times. For "at 5" the app asks if you mean morning or evening.',
      'Use the words in the task title. If two tasks match, the app asks which one you mean.',
      'If a day could mean two dates, such as "Friday" said on a Friday, the app asks which one.',
      'One command does one thing. Deleting a task is not supported.',
      'The text of your command, or your recording, is sent to OpenAI to understand it. The command page explains the details.',
    ],
    link: { to: '/voice', label: 'Open commands' },
  },
  {
    id: 'ai-priority', title: 'Automatic priority', availability: 'not-available',
    intro: 'Automatic priority is planned as a paid feature and is not switched on yet. Set priorities yourself in the matrix: nothing is missing from your plan without it.',
    link: { to: '/matrix', label: 'Set priorities yourself' },
  },
  {
    id: 'time-zone', title: 'Times look wrong', availability: 'free',
    intro: 'All times follow the time zone in your planning profile, not the clock of your device.',
    steps: [
      'Open your planning profile.',
      'Set "Time zone", for example Europe/Istanbul.',
      'Choose "Save planning profile".',
    ],
    notes: ['You can also set the gap the planner leaves between tasks there, from 0 to 60 minutes.'],
    link: { to: '/account', label: 'Open planning profile' },
  },
];

const fold = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

const textOf = (topic: HelpTopic) => fold([
  topic.title, AVAILABILITY_LABELS[topic.availability], topic.intro, ...(topic.steps ?? []), ...(topic.notes ?? []),
  ...(topic.terms ?? []).flatMap((term) => [term.name, term.text]),
  ...(topic.examples ?? []).flatMap((example) => [example.say, example.does]),
].join(' '));

/** Topics that contain every word of the search, in any order. An empty search keeps them all. */
export function searchHelp(query: string, topics: readonly HelpTopic[] = HELP_TOPICS): readonly HelpTopic[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return words.length ? topics.filter((topic) => { const text = textOf(topic); return words.every((word) => text.includes(word)); }) : topics;
}
