/**
 * DC-038 native audio lifecycle, with no React Native imports so every rule can be tested.
 *
 * Audio stays in memory: nothing is written to disk, so there is no temporary file to clean up.
 * Capture never starts or restarts by itself; only start() opens the microphone.
 */
import { downsample, encodeWav, joinChunks, MAX_SECONDS, MIN_SECONDS, TARGET_RATE } from '../../../../web/src/features/voice/audio';

/** No buffer for this long means the platform took the microphone away. */
export const STALL_MS = 2_000;
/** Android silences a recorder during a call: buffers keep coming, filled with exact zeros. */
export const DEAD_SILENCE_SECONDS = 2;

export type Permission = { granted: boolean; canAskAgain: boolean };
export type AudioChunk = { samples: Float32Array; sampleRate: number; channels: number };

export interface Microphone {
  getPermission(): Promise<Permission>;
  requestPermission(): Promise<Permission>;
  open(): Promise<void>;
  close(): void;
}

export type VoiceState =
  | { status: 'idle' }
  | { status: 'requesting' }
  | { status: 'allowed' }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'starting' }
  | { status: 'recording' }
  | { status: 'recorded'; wav: Uint8Array; seconds: number }
  | { status: 'interrupted'; reason: 'background' | 'microphone-lost' }
  | { status: 'failed'; reason: 'too-short' | 'unavailable' };

export class VoiceController {
  state: VoiceState = { status: 'idle' };
  #attempt = 0;
  #pending = false;
  #collecting = false;
  #chunks: Float32Array[] = [];
  #samples = 0;
  #rate = 0;
  #zeros = 0;
  #limit: ReturnType<typeof setTimeout> | null = null;
  #stall: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly microphone: Microphone,
    private readonly onChange: (state: VoiceState) => void,
    private readonly inForeground: () => boolean,
  ) {}

  async start(): Promise<void> {
    if (this.#pending || this.state.status === 'recording') return;
    const attempt = ++this.#attempt;
    const abandoned = () => attempt !== this.#attempt;
    this.#pending = true;
    this.discard();
    try {
      const current = await this.microphone.getPermission();
      if (abandoned()) return;
      if (!current.granted) {
        if (!current.canAskAgain) return this.#set({ status: 'denied', canAskAgain: false });
        // The system dialog can move the app out of the foreground, so granting never
        // starts a recording: the user taps again.
        this.#set({ status: 'requesting' });
        const answer = await this.microphone.requestPermission();
        if (abandoned()) return;
        return this.#set(answer.granted ? { status: 'allowed' } : { status: 'denied', canAskAgain: answer.canAskAgain });
      }
      if (!this.inForeground()) return this.#set({ status: 'interrupted', reason: 'background' });
      this.#set({ status: 'starting' });
      this.#collecting = true;
      await this.microphone.open();
      // Cancelled, or the app left the foreground, while the microphone was opening.
      if (abandoned()) return this.microphone.close();
      if (!this.inForeground()) return this.#interrupt('background');
      this.#set({ status: 'recording' });
      this.#limit = setTimeout(() => this.stop(), MAX_SECONDS * 1000);
      this.#watch();
    } catch {
      if (abandoned()) return;
      this.#end();
      this.#set({ status: 'failed', reason: 'unavailable' });
    } finally {
      this.#pending = false;
    }
  }

  add({ samples, sampleRate, channels }: AudioChunk): void {
    if (!this.#collecting || samples.length === 0) return;
    // A different rate mid-recording means the input device changed under us.
    if (this.#rate && sampleRate !== this.#rate) return this.#interrupt('microphone-lost');
    this.#rate = sampleRate;
    const mono = toMono(samples, channels);
    this.#zeros = mono.every((value) => value === 0) ? this.#zeros + mono.length : 0;
    if (this.#zeros >= DEAD_SILENCE_SECONDS * sampleRate) return this.#interrupt('microphone-lost');
    this.#chunks.push(mono);
    this.#samples += mono.length;
    if (this.state.status !== 'recording') return;
    if (this.#samples >= MAX_SECONDS * sampleRate) return this.stop();
    this.#watch();
  }

  stop(): void {
    if (this.state.status !== 'recording') return;
    const rate = this.#rate;
    const joined = joinChunks(this.#chunks, Math.floor(MAX_SECONDS * rate));
    this.#end();
    try {
      if (joined.length < MIN_SECONDS * rate) return this.#set({ status: 'failed', reason: 'too-short' });
      const samples = downsample(joined, rate, TARGET_RATE);
      const wav = encodeWav(samples, TARGET_RATE);
      this.#set({ status: 'recorded', wav, seconds: samples.length / TARGET_RATE });
      samples.fill(0);
    } catch {
      this.#set({ status: 'failed', reason: 'unavailable' });
    } finally {
      joined.fill(0);
    }
  }

  /** Stop whatever is in progress and drop all audio. */
  cancel(): void {
    this.#attempt++;
    this.#end();
    this.discard();
    this.#set({ status: 'idle' });
  }

  /** Erase a finished recording, for example after it has been uploaded. */
  discard(): void {
    if (this.state.status !== 'recorded') return;
    this.state.wav.fill(0);
    this.#set({ status: 'idle' });
  }

  /** `active`, `inactive` (iOS: call banner, control centre) or `background`. */
  appStateChanged(next: string): void {
    const busy = this.state.status === 'starting' || this.state.status === 'recording';
    if (busy && next !== 'active') this.#interrupt('background');
  }

  /** The partial recording is dropped: half a command must not be sent. */
  #interrupt(reason: 'background' | 'microphone-lost'): void {
    this.#attempt++;
    this.#end();
    this.#set({ status: 'interrupted', reason });
  }

  #watch(): void {
    if (this.#stall) clearTimeout(this.#stall);
    this.#stall = setTimeout(() => this.#interrupt('microphone-lost'), STALL_MS);
  }

  #end(): void {
    const open = this.#collecting;
    this.#collecting = false;
    if (this.#limit) clearTimeout(this.#limit);
    if (this.#stall) clearTimeout(this.#stall);
    this.#limit = this.#stall = null;
    for (const chunk of this.#chunks) chunk.fill(0);
    this.#chunks = [];
    this.#samples = this.#rate = this.#zeros = 0;
    if (open) this.microphone.close();
  }

  #set(state: VoiceState): void {
    this.state = state;
    this.onChange(state);
  }
}

/** Average interleaved channels. Always returns a copy the controller owns. */
function toMono(samples: Float32Array, channels: number): Float32Array {
  if (channels <= 1) return samples.slice();
  const mono = new Float32Array(Math.floor(samples.length / channels));
  for (let i = 0; i < mono.length; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += samples[i * channels + c]!;
    mono[i] = sum / channels;
  }
  return mono;
}
