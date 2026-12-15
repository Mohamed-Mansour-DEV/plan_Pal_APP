/**
 * DC-020: the only accepted recording format.
 *
 * The browser records raw PCM through Web Audio and encodes it as WAV
 * (16-bit, mono, 16 kHz). That is the same in every browser (no dependence on
 * MediaRecorder codec support), and it lets the server measure the ACTUAL
 * duration exactly from the bytes, as DC-002 requires (<= 30 seconds).
 */
export const SAMPLE_RATE = 16_000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2; // 16-bit mono
export const MAX_SECONDS = 30;
export const MIN_SECONDS = 0.25;
/** Largest valid upload: header + 30 s of audio, with room for small metadata chunks. */
export const MAX_UPLOAD_BYTES = 1_048_576;

export type WavCheck =
  | { ok: true; seconds: number }
  | { ok: false; reason: 'not_wav' | 'unsupported_format' | 'malformed' | 'too_short' | 'too_long' };

export const WAV_MESSAGES: Record<Exclude<WavCheck, { ok: true }>['reason'], string> = {
  not_wav: 'The recording must be a WAV file.',
  unsupported_format: 'The recording must be 16-bit mono PCM at 16 kHz.',
  malformed: 'The recording is damaged or incomplete.',
  too_short: 'The recording is too short. Hold the button and speak for at least a moment.',
  too_long: 'The recording is longer than 30 seconds.',
};

const tag = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** Check the exact format and the real duration from the bytes. Never trusts a client-declared length. */
export function checkWav(bytes: Uint8Array): WavCheck {
  if (bytes.length < 44 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') return { ok: false, reason: 'not_wav' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return { ok: false, reason: 'malformed' };
  let format: { pcm: boolean; channels: number; rate: number; bits: number; byteRate: number; align: number } | null = null;
  let dataBytes: number | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.length) return { ok: false, reason: 'malformed' };
    if (id === 'fmt ') {
      if (size < 16) return { ok: false, reason: 'malformed' };
      format = {
        pcm: view.getUint16(start, true) === 1, channels: view.getUint16(start + 2, true), rate: view.getUint32(start + 4, true),
        byteRate: view.getUint32(start + 8, true), align: view.getUint16(start + 12, true), bits: view.getUint16(start + 14, true),
      };
    } else if (id === 'data') {
      if (dataBytes !== null || size % 2 !== 0) return { ok: false, reason: 'malformed' };
      dataBytes = size;
    }
    offset = start + size + (size % 2); // chunks are padded to an even length
  }
  if (offset !== bytes.length || !format || dataBytes === null) return { ok: false, reason: 'malformed' };
  if (!format.pcm || format.channels !== 1 || format.rate !== SAMPLE_RATE || format.bits !== 16 ||
      format.byteRate !== BYTES_PER_SECOND || format.align !== 2) return { ok: false, reason: 'unsupported_format' };
  const seconds = dataBytes / BYTES_PER_SECOND;
  if (seconds > MAX_SECONDS) return { ok: false, reason: 'too_long' };
  if (seconds < MIN_SECONDS) return { ok: false, reason: 'too_short' };
  return { ok: true, seconds };
}
