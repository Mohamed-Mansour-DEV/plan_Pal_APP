# DC-001 model configuration

## Candidate configuration

- Contextual evidence extraction: `gpt-6.1-sol` through the Responses API with strict Structured Outputs.
- Bounded recorded-audio transcription: `gpt-transcribe` through the transcription endpoint.

Official references:

- <https://developers.openai.com/api/docs/models>
- <https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses>
- <https://developers.openai.com/api/docs/guides/speech-to-text>

The classification candidate balances capability and cost. The transcription candidate is the current recommended starting model for completed or bounded recordings. Model IDs are server-side configuration and do not redefine PlanPal's deterministic policy.

## Guarded verification

Run `npm run verify:models` only when all of the following are configured outside Git:

- `OPENAI_API_KEY` from a funded OpenAI API project;
- exact `OPENAI_MODEL_ID` and `OPENAI_TRANSCRIPTION_MODEL_ID` values;
- `OPENAI_LIVE_EVAL_APPROVED=I_APPROVE` after owner authorization of the small live cost.

The evaluator requires a schema-valid evidence result with the expected supported goal relationship and verifies the bounded-audio transcription endpoint. The Responses request uses `store: false`, and the transcription probe contains only generated silence rather than user audio. Normal CI does not call OpenAI.

## Current status

**BLOCKED / NOT LIVE VERIFIED:** no API project key or spending approval is available on this machine as of 8 November 2026. The [simulated ownership, access and budget plan](simulated-openai-api-setup.md) authorizes mock development only. No account, credential, funding or live usage was created, and code, mocks and documentation do not substitute for a live result.
