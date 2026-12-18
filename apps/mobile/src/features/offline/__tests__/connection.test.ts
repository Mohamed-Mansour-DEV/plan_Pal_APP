import { ConnectionMonitor, monitoredFetch, PROBE_INTERVAL_MS } from '../connection';

/** Never answers; ends only when the request is aborted. */
const hanging = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Aborted'))));

describe('connection state', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('goes offline when a request gets no answer and counts the return of the connection', async () => {
    const monitor = new ConnectionMonitor();
    const listener = jest.fn();
    monitor.subscribe(listener);
    const network = jest.fn().mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValue(new Response('{}'));
    const send = monitoredFetch(network, monitor);
    await expect(send('https://api.test/a')).rejects.toThrow('Network request failed');
    expect(monitor.state).toEqual({ online: false, reconnects: 0 });
    await send('https://api.test/a');
    expect(monitor.state).toEqual({ online: true, reconnects: 1 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('a server error is still an answer', async () => {
    const monitor = new ConnectionMonitor();
    await monitoredFetch(async () => new Response('{}', { status: 503 }), monitor)('https://api.test/a');
    expect(monitor.state.online).toBe(true);
  });

  it('a request the app cancelled says nothing about the connection', async () => {
    const monitor = new ConnectionMonitor();
    const caller = new AbortController();
    const pending = monitoredFetch(hanging, monitor)('https://api.test/a', { signal: caller.signal });
    caller.abort();
    await expect(pending).rejects.toThrow('Aborted');
    expect(monitor.state.online).toBe(true);
  });

  it('gives up on a connection that never answers', async () => {
    const monitor = new ConnectionMonitor();
    const pending = expect(monitoredFetch(hanging, monitor, 5_000)('https://api.test/a')).rejects.toBeInstanceOf(TypeError);
    await jest.advanceTimersByTimeAsync(5_000);
    await pending;
    expect(monitor.state.online).toBe(false);
  });

  it('one failed request is confirmed first, so a single broken address never takes the app offline', async () => {
    const monitor = new ConnectionMonitor();
    const listener = jest.fn();
    monitor.subscribe(listener);
    monitor.setProbe(async () => monitor.answered());
    for (let i = 0; i < 3; i++) {
      monitor.failed();
      await jest.advanceTimersByTimeAsync(0);
    }
    expect(listener).not.toHaveBeenCalled();
    monitor.setProbe(async () => monitor.failed());
    monitor.failed();
    await jest.advanceTimersByTimeAsync(0);
    expect(monitor.state.online).toBe(false);
    monitor.setProbe(null);
  });

  it('checks every few seconds while offline only, and overlapping checks share one request', async () => {
    const monitor = new ConnectionMonitor();
    const probe = jest.fn(async () => undefined);
    monitor.setProbe(probe);
    await jest.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 3);
    expect(probe).not.toHaveBeenCalled();
    monitor.lost();
    await jest.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 2);
    expect(probe).toHaveBeenCalledTimes(2);
    await Promise.all([monitor.check(), monitor.check()]);
    expect(probe).toHaveBeenCalledTimes(3);
    monitor.answered();
    await jest.advanceTimersByTimeAsync(PROBE_INTERVAL_MS * 2);
    expect(probe).toHaveBeenCalledTimes(3);
  });
});
