/** DC-047: latency, rate limiting (429) and failures of every AI provider call. */
import { logEvent } from './log.js';

export function observedFetch(operation: 'classification' | 'commands' | 'transcription', fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const started = performance.now();
    let status: number | null = null;
    try {
      const response = await fetchImpl(input, init);
      status = response.status;
      return response;
    } finally {
      logEvent('provider_call', { operation, status }, [
        { name: 'ProviderCalls', value: 1, unit: 'Count' },
        { name: 'ProviderLatency', value: Math.round(performance.now() - started), unit: 'Milliseconds' },
        { name: 'Provider429', value: status === 429 ? 1 : 0, unit: 'Count' },
        // No response at all (network, timeout) counts as a provider error.
        { name: 'ProviderErrors', value: status === null || status >= 500 ? 1 : 0, unit: 'Count' },
      ]);
    }
  };
}
