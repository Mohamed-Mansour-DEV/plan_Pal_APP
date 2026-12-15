/**
 * DC-020 microphone capture. Raw samples stay in memory only (never in
 * storage, never logged) and are dropped on stop, cancel or error.
 */
import { captureProblem, captureSupport, encodeWav, downsample, joinChunks, MAX_SECONDS, TARGET_RATE, UPLOAD_TYPE, type CaptureProblem } from './audio';

export class CaptureError extends Error {
  constructor(readonly problem: CaptureProblem) { super(problem); }
}

/** Collect raw input frames on the audio thread and post copies to the page. */
const WORKLET = `class PlanPalCapture extends AudioWorkletProcessor {
  process(inputs) { const channel = inputs[0] && inputs[0][0]; if (channel && channel.length) this.port.postMessage(channel.slice(0)); return true; }
}
registerProcessor('plan-pal-capture', PlanPalCapture);`;

type AudioContextClass = typeof AudioContext;

function audioContextClass(): AudioContextClass | undefined {
  return globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext;
}

export function browserCaptureProblem(): CaptureProblem | null {
  return captureSupport({
    isSecureContext: globalThis.isSecureContext === true,
    hasGetUserMedia: typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function',
    hasAudioContext: audioContextClass() !== undefined,
  });
}

export interface RecorderEvents {
  /** The 30-second limit was reached; capture has already stopped. */
  onLimit(recording: Blob): void;
  /** The microphone was lost (unplugged, revoked) while recording; capture has stopped and audio is dropped. */
  onLost(problem: CaptureProblem): void;
}

export class VoiceRecorder {
  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #nodes: AudioNode[] = [];
  #chunks: Float32Array[] = [];
  #samples = 0;
  #rate = TARGET_RATE;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #moduleUrl: string | null = null;
  #active = false;

  constructor(private readonly events: RecorderEvents) {}
  get active() { return this.#active; }

  async start(): Promise<void> {
    if (this.#active) return;
    const problem = browserCaptureProblem();
    if (problem) throw new CaptureError(problem);
    try {
      this.#stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      const Context = audioContextClass()!;
      this.#context = new Context();
      if (this.#context.state === 'suspended') await this.#context.resume();
      this.#rate = this.#context.sampleRate;
      const source = this.#context.createMediaStreamSource(this.#stream);
      const sink = this.#context.createGain();
      sink.gain.value = 0; // keep the graph running without playing the microphone back
      let capture: AudioNode;
      if (this.#context.audioWorklet) {
        this.#moduleUrl = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        await this.#context.audioWorklet.addModule(this.#moduleUrl);
        const node = new AudioWorkletNode(this.#context, 'plan-pal-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
        node.port.onmessage = (event: MessageEvent<Float32Array>) => this.#add(event.data);
        capture = node;
      } else {
        // Older Safari: no AudioWorklet. The deprecated processor still delivers the same samples.
        const node = this.#context.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = (event) => this.#add(event.inputBuffer.getChannelData(0).slice(0));
        capture = node;
      }
      source.connect(capture);
      capture.connect(sink);
      sink.connect(this.#context.destination);
      this.#nodes = [source, capture, sink];
      for (const track of this.#stream.getAudioTracks()) track.addEventListener('ended', this.#lost);
      this.#chunks = [];
      this.#samples = 0;
      this.#active = true;
      this.#timer = setTimeout(() => this.#limit(), MAX_SECONDS * 1000);
    } catch (error) {
      await this.#release();
      throw error instanceof CaptureError ? error : new CaptureError(captureProblem(error));
    }
  }

  /** Stop and return the recording as a WAV blob. Raw samples are dropped. */
  async stop(): Promise<Blob> {
    const recording = this.#encode();
    await this.#release();
    return recording;
  }

  /** Stop every track and drop the audio. */
  async cancel(): Promise<void> { await this.#release(); }

  #add(chunk: Float32Array) {
    if (!this.#active) return;
    const max = Math.ceil(MAX_SECONDS * this.#rate);
    if (this.#samples >= max) return;
    this.#chunks.push(chunk);
    this.#samples += chunk.length;
  }

  #encode(): Blob {
    const joined = joinChunks(this.#chunks, Math.floor(MAX_SECONDS * this.#rate));
    const wav = encodeWav(downsample(joined, this.#rate, TARGET_RATE), TARGET_RATE);
    joined.fill(0);
    return new Blob([wav as BlobPart], { type: UPLOAD_TYPE });
  }

  #limit = () => {
    if (!this.#active) return;
    const recording = this.#encode();
    void this.#release().then(() => this.events.onLimit(recording));
  };

  #lost = () => {
    if (!this.#active) return;
    void this.#release().then(() => this.events.onLost('failed'));
  };

  async #release() {
    this.#active = false;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    for (const track of this.#stream?.getTracks() ?? []) { track.removeEventListener('ended', this.#lost); track.stop(); }
    this.#stream = null;
    for (const node of this.#nodes) { try { node.disconnect(); } catch { /* already disconnected */ } }
    this.#nodes = [];
    const context = this.#context;
    this.#context = null;
    if (context && context.state !== 'closed') { try { await context.close(); } catch { /* already closed */ } }
    if (this.#moduleUrl) URL.revokeObjectURL(this.#moduleUrl);
    this.#moduleUrl = null;
    for (const chunk of this.#chunks) chunk.fill(0);
    this.#chunks = [];
    this.#samples = 0;
  }
}
