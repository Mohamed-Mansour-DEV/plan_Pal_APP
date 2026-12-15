/**
 * DC-020: a strict multipart/form-data reader for exactly one field, `audio`.
 *
 * Only what the transcription route needs: one WAV part, nothing else. The
 * bytes live in a private field, so request hooks that walk the body (the
 * DC-003 ownership checks) see no enumerable data, and `wipe()` overwrites the
 * request buffer once the provider call is over.
 */
import { DomainError } from '../domain/http.js';

const invalid = (message: string) => new DomainError(422, 'VALIDATION_ERROR', message);
const AUDIO_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave']);
const MAX_HEADER_BYTES = 1024;

export class AudioUpload {
  readonly #body: Buffer;
  readonly #start: number;
  readonly #end: number;
  constructor(body: Buffer, start: number, end: number) { this.#body = body; this.#start = start; this.#end = end; }
  bytes(): Buffer { return this.#body.subarray(this.#start, this.#end); }
  /** Overwrite the whole request body (best effort: no copy of the audio outlives the request). */
  wipe() { this.#body.fill(0); }
  toJSON() { return '[audio]'; } // never serialised into logs or errors
}

/** Holds no enumerable fields, so identity hooks that walk `request.body` never touch the bytes. */
export class AudioForm {
  readonly #audio: AudioUpload | null;
  readonly #body: Buffer;
  constructor(audio: AudioUpload | null, body: Buffer) { this.#audio = audio; this.#body = body; }
  get audio() { return this.#audio; }
  wipe() { this.#body.fill(0); }
  toJSON() { return '[audio form]'; }
}

function boundaryOf(contentType: string | undefined): string {
  const match = /^multipart\/form-data\s*;(?:.*;)?\s*boundary=(?:"([^"]{1,70})"|([^\s;"]{1,70}))/i.exec(contentType ?? '');
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) throw invalid('Send the recording as multipart/form-data.');
  return boundary;
}

/** Parse the body into at most one `audio` part. Any other field, a second file or a malformed body is refused. */
export function parseAudioForm(body: Buffer, contentType: string | undefined): AudioForm {
  const boundary = boundaryOf(contentType);
  const delimiter = Buffer.from(`--${boundary}`);
  const separator = Buffer.from(`\r\n--${boundary}`);
  if (!body.subarray(0, delimiter.length).equals(delimiter)) throw invalid('The upload is not valid multipart data.');
  let audio: AudioUpload | null = null;
  let cursor = delimiter.length;
  for (;;) {
    if (body.subarray(cursor, cursor + 2).toString('latin1') === '--') break; // closing delimiter
    if (body.subarray(cursor, cursor + 2).toString('latin1') !== '\r\n') throw invalid('The upload is not valid multipart data.');
    const headersStart = cursor + 2;
    const headersEnd = body.indexOf('\r\n\r\n', headersStart, 'latin1');
    if (headersEnd < 0 || headersEnd - headersStart > MAX_HEADER_BYTES) throw invalid('The upload is not valid multipart data.');
    const headers = body.subarray(headersStart, headersEnd).toString('latin1').split('\r\n');
    const disposition = headers.find((line) => /^content-disposition:/i.test(line)) ?? '';
    const name = /;\s*name="([^"]*)"/i.exec(disposition)?.[1];
    const type = (headers.find((line) => /^content-type:/i.test(line)) ?? '').replace(/^content-type:\s*/i, '').split(';')[0]!.trim().toLowerCase();
    const contentStart = headersEnd + 4;
    const contentEnd = body.indexOf(separator, contentStart);
    if (contentEnd < 0) throw invalid('The upload is not valid multipart data.');
    if (name !== 'audio') throw invalid('Only one field, "audio", is accepted.');
    if (audio) throw invalid('Send exactly one recording.');
    if (!AUDIO_TYPES.has(type)) throw invalid('The recording must be audio/wav.');
    audio = new AudioUpload(body, contentStart, contentEnd);
    cursor = contentEnd + separator.length;
  }
  return new AudioForm(audio, body);
}
