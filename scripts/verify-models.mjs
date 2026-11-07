const required = ['OPENAI_API_KEY', 'OPENAI_MODEL_ID', 'OPENAI_TRANSCRIPTION_MODEL_ID'];
const missing = required.filter(name => !process.env[name]?.trim());

if (missing.length > 0) {
  console.error(`BLOCKED: missing ${missing.join(', ')}. Configure funded project access without committing secrets.`);
  process.exit(2);
}
if (process.env.OPENAI_LIVE_EVAL_APPROVED !== 'I_APPROVE') {
  console.error('BLOCKED: set OPENAI_LIVE_EVAL_APPROVED=I_APPROVE only after the owner authorizes live provider spending.');
  process.exit(2);
}

const apiKey = process.env.OPENAI_API_KEY;
const classificationModel = process.env.OPENAI_MODEL_ID;
const transcriptionModel = process.env.OPENAI_TRANSCRIPTION_MODEL_ID;
const headers = { Authorization: `Bearer ${apiKey}` };

const responseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['goal_matches', 'critical_obligation', 'deadline_candidate', 'ambiguities'],
  properties: {
    goal_matches: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['goal_id', 'reason'],
        properties: { goal_id: { type: 'string' }, reason: { type: 'string' } },
      },
    },
    critical_obligation: {
      type: 'object',
      additionalProperties: false,
      required: ['value', 'evidence'],
      properties: {
        value: { type: 'boolean' },
        evidence: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      },
    },
    deadline_candidate: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    ambiguities: { type: 'array', items: { type: 'string' } },
  },
};

function responseText(payload) {
  return payload.output
    ?.flatMap(item => item.content ?? [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text)
    .join('') ?? '';
}

async function verifyClassification() {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: classificationModel,
      store: false,
      reasoning: { effort: 'low' },
      input: [
        {
          role: 'developer',
          content: 'Extract only supported task evidence. Never invent a goal or deadline. Return strict JSON.',
        },
        {
          role: 'user',
          content: 'Current goal goal-course is “Pass the course”. Task: Submit the assessed assignment tomorrow so I can pass the course.',
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'planpal_evidence_check',
          strict: true,
          schema: responseSchema,
        },
      },
    }),
  });
  if (!response.ok) throw new Error(`Responses API evaluation failed with HTTP ${response.status}.`);
  const output = JSON.parse(responseText(await response.json()));
  if (!output.critical_obligation?.value || !output.goal_matches?.some(match => match.goal_id === 'goal-course')) {
    throw new Error('Classification evaluation returned schema-valid but unacceptable evidence.');
  }
  console.log(`PASS structured classification evaluation: ${classificationModel}`);
}

function silentWav() {
  const sampleRate = 16000;
  const samples = sampleRate / 2;
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const write = (offset, value) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples * 2, true);
  return buffer;
}

async function verifyTranscription() {
  const form = new FormData();
  form.append('model', transcriptionModel);
  form.append('file', new Blob([silentWav()], { type: 'audio/wav' }), 'dc001-silence.wav');
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers,
    body: form,
  });
  if (!response.ok) throw new Error(`Transcription API evaluation failed with HTTP ${response.status}.`);
  const payload = await response.json();
  if (typeof payload.text !== 'string') throw new Error('Transcription response did not contain text.');
  console.log(`PASS bounded-audio endpoint evaluation: ${transcriptionModel}`);
}

try {
  await verifyClassification();
  await verifyTranscription();
  console.log('Live model configuration verified.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Live model verification failed.');
  process.exitCode = 1;
}
