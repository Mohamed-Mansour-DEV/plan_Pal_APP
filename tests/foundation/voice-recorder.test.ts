/**
 * DC-020 review fixes: the VoiceRecorder state machine, with a fake microphone and a fake
 * AudioContext (no browser). Every await inside start() is held open by the test, so a
 * cancel can be placed exactly in each gap.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureCancelled, VoiceRecorder } from '../../apps/web/src/features/voice/recorder';

class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  stop() { this.readyState = 'ended'; }
  addEventListener() {}
  removeEventListener() {}
}
class FakeStream {
  tracks = [new FakeTrack()];
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
}
const node = () => ({ connect() {}, disconnect() {} });

/** A deferred promise the test resolves when it wants the awaited step to finish. */
function gate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { open = resolve; });
  return { promise, open };
}

let streams: FakeStream[];
let contexts: FakeContext[];
let micGate: ReturnType<typeof gate<void>> | null;
let resumeGate: ReturnType<typeof gate<void>> | null;
let sampleRate: number;
let processor: { onaudioprocess: ((event: { inputBuffer: { getChannelData(): Float32Array } }) => void) | null };

class FakeContext {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  sampleRate = sampleRate;
  destination = node();
  audioWorklet = undefined;
  constructor() { contexts.push(this); }
  async resume() { if (resumeGate) await resumeGate.promise; this.state = 'running'; }
  async close() { this.state = 'closed'; }
  createMediaStreamSource() { return node(); }
  createGain() { return { ...node(), gain: { value: 1 } }; }
  createScriptProcessor() { processor = { ...node(), onaudioprocess: null }; return processor; }
}

/** Feed `seconds` of a tone through the (fake) audio thread. */
function speak(seconds: number) {
  const samples = new Float32Array(Math.round(seconds * sampleRate)).map((_, i) => Math.sin(i / 10) * 0.5);
  processor.onaudioprocess!({ inputBuffer: { getChannelData: () => samples } });
}
const live = () => streams.flatMap((stream) => stream.tracks).filter((track) => track.readyState === 'live').length;

beforeEach(() => {
  streams = []; contexts = []; micGate = null; resumeGate = null; sampleRate = 48_000;
  vi.useFakeTimers();
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => {
    if (micGate) await micGate.promise; // the permission prompt is open until the test opens the gate
    const stream = new FakeStream();
    streams.push(stream);
    return stream;
  } } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const events = () => ({ onLimit: vi.fn(), onLost: vi.fn() });

describe('VoiceRecorder start(): cancel after every await (review: mic stayed on after leaving)', () => {
  it('cancel while the permission prompt is open: start() is abandoned and the late stream is stopped', async () => {
    micGate = gate<void>();
    const recorder = new VoiceRecorder(events());
    const starting = recorder.start();
    expect(recorder.busy).toBe(true);
    await recorder.cancel(); // Cancel button, leaving the page or hiding it
    micGate.open();
    await expect(starting).rejects.toBeInstanceOf(CaptureCancelled);
    expect(streams).toHaveLength(1);
    expect(live()).toBe(0); // the microphone granted late is closed again
    expect(contexts).toHaveLength(0); // no audio graph was ever built
    expect(recorder.active).toBe(false);
    expect(recorder.busy).toBe(false);
    vi.advanceTimersByTime(31_000);
    expect(await recorder.stop()).toBeNull(); // nothing to upload, ever
  });

  it('cancel while the audio context is starting: the context is closed and the stream stopped', async () => {
    resumeGate = gate<void>();
    const recorder = new VoiceRecorder(events());
    const starting = recorder.start();
    await vi.waitFor(() => expect(contexts).toHaveLength(1));
    await recorder.cancel();
    resumeGate.open();
    await expect(starting).rejects.toBeInstanceOf(CaptureCancelled);
    expect(live()).toBe(0);
    expect(contexts[0]!.state).toBe('closed');
    expect(recorder.active).toBe(false);
  });

  it('an abandoned start never disturbs a newer recording', async () => {
    micGate = gate<void>();
    const recorder = new VoiceRecorder(events());
    const first = recorder.start();
    await recorder.cancel();
    const firstGate = micGate;
    micGate = null;
    await recorder.start(); // the person pressed Start again and allowed the microphone
    expect(recorder.active).toBe(true);
    firstGate.open();
    await expect(first).rejects.toBeInstanceOf(CaptureCancelled);
    expect(recorder.active).toBe(true);
    expect(streams[0]!.tracks[0]!.readyState).toBe('live'); // the new recording's microphone stays on
    expect(streams[1]!.tracks[0]!.readyState).toBe('ended'); // the late, abandoned one is closed
    await recorder.cancel();
    expect(live()).toBe(0);
  });
});

describe('VoiceRecorder stop()', () => {
  it('returns a WAV once and then does nothing (review: Stop and the 30 s limit could both upload)', async () => {
    const recorder = new VoiceRecorder(events());
    expect(await recorder.stop()).toBeNull(); // never started
    await recorder.start();
    speak(1);
    const blob = await recorder.stop();
    expect(blob).toBeInstanceOf(Blob);
    expect(blob!.size).toBe(44 + 16_000 * 2);
    expect(await recorder.stop()).toBeNull(); // a second Stop sends nothing
    expect(live()).toBe(0);
  });

  it('after the 30-second limit has stopped and sent, Stop does nothing', async () => {
    const handlers = events();
    const recorder = new VoiceRecorder(handlers);
    await recorder.start();
    speak(2);
    vi.advanceTimersByTime(30_000);
    expect(await recorder.stop()).toBeNull();
    await vi.waitFor(() => expect(handlers.onLimit).toHaveBeenCalledTimes(1));
    expect(live()).toBe(0);
  });

  it('releases the microphone even when encoding fails (review: release in finally)', async () => {
    sampleRate = 8_000; // below 16 kHz: encoding the recording throws
    const recorder = new VoiceRecorder(events());
    await recorder.start();
    speak(1);
    await expect(recorder.stop()).rejects.toThrow();
    expect(live()).toBe(0);
    expect(contexts[0]!.state).toBe('closed');
    expect(recorder.active).toBe(false);
  });

  it('a failed encoding at the 30-second limit releases the microphone and reports a failure, not an upload', async () => {
    sampleRate = 8_000;
    const handlers = events();
    const recorder = new VoiceRecorder(handlers);
    await recorder.start();
    speak(1);
    vi.advanceTimersByTime(30_000);
    await vi.waitFor(() => expect(handlers.onLost).toHaveBeenCalledWith('failed'));
    expect(handlers.onLimit).not.toHaveBeenCalled();
    expect(live()).toBe(0);
  });
});
