import { checkWav } from '../../../../../api/src/modules/transcription/wav';
import { DEAD_SILENCE_SECONDS, STALL_MS, VoiceController, type Microphone, type VoiceState } from '../controller';

const granted = { granted: true, canAskAgain: true };

function setup(overrides: Partial<Microphone> = {}) {
  const close = jest.fn();
  const microphone = {
    getPermission: jest.fn(async () => granted),
    requestPermission: jest.fn(async () => granted),
    open: jest.fn(async () => {}),
    close,
    ...overrides,
  };
  const app = { foreground: true };
  const states: VoiceState[] = [];
  const controller = new VoiceController(microphone, (state) => states.push(state), () => app.foreground);
  return { controller, microphone, close, app, states };
}

/** `seconds` of audible (or silent) audio in 100 ms buffers, like the native stream. */
function speak(controller: VoiceController, seconds: number, { rate = 48_000, channels = 1, value = 0.25 } = {}) {
  for (let i = 0; i < Math.round(seconds * 10); i++) {
    controller.add({ samples: new Float32Array((rate / 10) * channels).fill(value), sampleRate: rate, channels });
  }
}

/** Held in a function so TypeScript does not narrow the status between calls. */
const status = (controller: VoiceController): string => controller.state.status;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('recording', () => {
  it.each([[16_000, 1], [44_100, 1], [48_000, 2]])('produces a WAV the server accepts from %i Hz, %i channel(s)', async (rate, channels) => {
    const { controller, microphone } = setup();
    await controller.start();
    speak(controller, 1, { rate, channels });
    controller.stop();
    expect(microphone.close).toHaveBeenCalledTimes(1);
    if (controller.state.status !== 'recorded') throw new Error(status(controller));
    expect(checkWav(controller.state.wav)).toEqual({ ok: true, seconds: expect.closeTo(1, 2) });
  });

  it('stops at 30 seconds and never keeps more', async () => {
    const { controller, microphone } = setup();
    await controller.start();
    speak(controller, 31);
    if (controller.state.status !== 'recorded') throw new Error(status(controller));
    expect(checkWav(controller.state.wav)).toEqual({ ok: true, seconds: 30 });
    expect(microphone.close).toHaveBeenCalledTimes(1);
  });

  it('rejects a recording that is too short', async () => {
    const { controller } = setup();
    await controller.start();
    speak(controller, 0.1);
    controller.stop();
    expect(controller.state).toEqual({ status: 'failed', reason: 'too-short' });
  });

  it('erases the recording on delete and on cancel', async () => {
    const { controller } = setup();
    await controller.start();
    speak(controller, 1);
    controller.stop();
    if (controller.state.status !== 'recorded') throw new Error(status(controller));
    const { wav } = controller.state;
    controller.cancel();
    expect(wav.every((byte) => byte === 0)).toBe(true);
    expect(status(controller)).toBe('idle');
  });
});

describe('permission', () => {
  it('never starts recording from the permission dialog', async () => {
    const { controller, microphone } = setup({ getPermission: jest.fn(async () => ({ granted: false, canAskAgain: true })) });
    await controller.start();
    expect(status(controller)).toBe('allowed');
    expect(microphone.open).not.toHaveBeenCalled();
  });

  it('reports a permanent denial without asking again', async () => {
    const { controller, microphone } = setup({ getPermission: jest.fn(async () => ({ granted: false, canAskAgain: false })) });
    await controller.start();
    expect(controller.state).toEqual({ status: 'denied', canAskAgain: false });
    expect(microphone.requestPermission).not.toHaveBeenCalled();
    expect(microphone.open).not.toHaveBeenCalled();
  });

  it('recovers once permission is turned on in settings', async () => {
    const getPermission = jest.fn(async () => ({ granted: false, canAskAgain: false }));
    const { controller } = setup({ getPermission });
    await controller.start();
    getPermission.mockResolvedValue(granted);
    await controller.start();
    expect(status(controller)).toBe('recording');
  });
});

describe('interruptions', () => {
  it.each(['background', 'inactive'])('drops the audio when the app becomes %s, and does not restart', async (next) => {
    const { controller, microphone } = setup();
    await controller.start();
    speak(controller, 1);
    controller.appStateChanged(next);
    expect(controller.state).toEqual({ status: 'interrupted', reason: 'background' });
    controller.appStateChanged('active');
    speak(controller, 1);
    jest.advanceTimersByTime(60_000);
    expect(status(controller)).toBe('interrupted');
    expect(microphone.open).toHaveBeenCalledTimes(1);
    expect(microphone.close).toHaveBeenCalledTimes(1);
  });

  it('notices when buffers stop arriving', async () => {
    const { controller, microphone } = setup();
    await controller.start();
    speak(controller, 1);
    jest.advanceTimersByTime(STALL_MS);
    expect(controller.state).toEqual({ status: 'interrupted', reason: 'microphone-lost' });
    expect(microphone.close).toHaveBeenCalledTimes(1);
  });

  it('notices a silenced microphone (Android call)', async () => {
    const { controller } = setup();
    await controller.start();
    speak(controller, 1);
    speak(controller, DEAD_SILENCE_SECONDS, { value: 0 });
    expect(controller.state).toEqual({ status: 'interrupted', reason: 'microphone-lost' });
  });

  it('stops when the input rate changes mid-recording', async () => {
    const { controller } = setup();
    await controller.start();
    speak(controller, 1, { rate: 48_000 });
    speak(controller, 0.1, { rate: 16_000 });
    expect(controller.state).toEqual({ status: 'interrupted', reason: 'microphone-lost' });
  });

  it('closes a microphone that finishes opening after cancel', async () => {
    let opened = () => {};
    const { controller, close } = setup({ open: jest.fn(() => new Promise<void>((resolve) => { opened = resolve; })) });
    const starting = controller.start();
    await Promise.resolve();
    controller.cancel();
    close.mockClear();
    opened();
    await starting;
    expect(close).toHaveBeenCalledTimes(1);
    expect(status(controller)).toBe('idle');
  });

  it('does not open the microphone when the app is already in the background', async () => {
    const { controller, microphone, app } = setup();
    app.foreground = false;
    await controller.start();
    expect(microphone.open).not.toHaveBeenCalled();
  });

  it('reports a microphone another app is holding', async () => {
    const { controller, microphone } = setup({ open: jest.fn(async () => { throw new Error('busy'); }) });
    await controller.start();
    expect(controller.state).toEqual({ status: 'failed', reason: 'unavailable' });
    expect(microphone.close).toHaveBeenCalledTimes(1);
  });
});
