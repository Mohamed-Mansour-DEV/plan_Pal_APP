/**
 * DC-041 AI-sharing disclosure. The same text and version ship in the native app
 * (apps/mobile/src/features/consent/disclosure.ts) and the API accepts a grant only for
 * AI_SHARING_DOCUMENT_VERSION (apps/api/src/modules/consent/consent.ts). A test keeps the three equal.
 * Change the version whenever this text changes: existing grants then stop allowing transmission.
 */
export const AI_SHARING_DOCUMENT_VERSION = 'ai-sharing-2026-12-v1';

export const AI_DISCLOSURE = {
  title: 'AI processing',
  summary: 'Paid AI features send some of your data to OpenAI, our AI provider, so it can be processed. Nothing is sent until you turn this on.',
  points: [
    'Voice capture: your recording (up to 30 seconds) is sent to turn it into text. Plan Pal does not store the recording or the text.',
    'Command preview: only the text of the command you type or speak is sent. No task names, IDs or dates.',
    'Automatic classification: a task’s title, notes and consequence, with your goal titles and responsibilities, are sent to suggest a priority.',
    'OpenAI may keep abuse-monitoring logs of requests for up to 30 days.',
    'Turning this off stops new requests at once. A request already sent cannot be recalled; its result is discarded and nothing is saved.',
    'Without it you can still add, prioritize and plan tasks yourself.',
    'The microphone is separate: your browser or device asks for it only when you start recording.',
  ],
} as const;
