import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ApiError } from '../../identity/session';
import { AiConsentSection, allowsAiSharing, type ApiRequest, type Consent } from '../AiConsentSection';
import { AI_DISCLOSURE, AI_SHARING_DOCUMENT_VERSION } from '../disclosure';

const OWNER = '11111111-1111-4111-8111-111111111111';
const off: Consent = { owner_id: OWNER, version: 1, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION, granted_at: null, revoked_at: null };

/** A stand-in for AccountSession.request that keeps one consent row, like the API. */
function fakeApi(initial: Consent = off) {
  let row = { ...initial };
  const calls: { path: string; method: string; body: unknown }[] = [];
  const request = jest.fn(async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method, body });
    if (method === 'PATCH') {
      if (body.expected_version !== row.version) throw new ApiError('conflict', 409, 'VERSION_CONFLICT', null);
      row = body.ai_sharing
        ? { ...row, version: row.version + 1, ai_sharing: true, document_version: body.document_version, granted_at: '2026-12-16T09:00:00.000Z', revoked_at: null }
        : { ...row, version: row.version + 1, ai_sharing: false, revoked_at: '2026-12-16T09:05:00.000Z' };
    }
    return { ...row };
  }) as jest.MockedFunction<ApiRequest>;
  return { request, calls, set: (next: Partial<Consent>) => { row = { ...row, ...next }; } };
}

describe('DC-041 native AI consent', () => {
  it('shows the full disclosure and starts with AI processing off', async () => {
    const api = fakeApi();
    await render(<AiConsentSection request={api.request} />);
    expect(screen.getByText(AI_DISCLOSURE.title)).toBeTruthy();
    for (const point of AI_DISCLOSURE.points) expect(screen.getByText(`• ${point}`)).toBeTruthy();
    expect(await screen.findByText('AI processing is off. No AI requests are sent.')).toBeTruthy();
    expect(api.calls).toEqual([{ path: '/api/v1/consents', method: 'GET', body: undefined }]);
  });

  it('records an explicit grant for the current notice, then revokes it', async () => {
    const api = fakeApi();
    await render(<AiConsentSection request={api.request} />);
    await fireEvent.press(await screen.findByText('Agree and turn on AI processing'));
    expect(await screen.findByText('AI processing is on.')).toBeTruthy();
    expect(api.calls[1]).toEqual({ path: '/api/v1/consents', method: 'PATCH',
      body: { expected_version: 1, ai_sharing: true, document_version: AI_SHARING_DOCUMENT_VERSION } });
    await fireEvent.press(screen.getByText('Turn off AI processing'));
    expect(await screen.findByText('AI processing is off. No AI requests are sent.')).toBeTruthy();
    expect(api.calls[2]?.body).toEqual({ expected_version: 2, ai_sharing: false, document_version: AI_SHARING_DOCUMENT_VERSION });
  });

  it('asks again when the stored grant is for an older notice', async () => {
    const api = fakeApi({ ...off, ai_sharing: true, document_version: 'ai-sharing-older', granted_at: '2026-01-01T00:00:00.000Z' });
    await render(<AiConsentSection request={api.request} />);
    expect(await screen.findByText(/This notice has changed/)).toBeTruthy();
    expect(screen.getByText('Agree and turn on AI processing')).toBeTruthy();
    expect(allowsAiSharing({ ...off, ai_sharing: true, document_version: 'ai-sharing-older' })).toBe(false);
  });

  it('reloads after a change made on another device', async () => {
    const api = fakeApi();
    await render(<AiConsentSection request={api.request} />);
    await screen.findByText('Agree and turn on AI processing');
    api.set({ version: 2, ai_sharing: true, granted_at: '2026-12-16T08:00:00.000Z' });
    await fireEvent.press(screen.getByText('Agree and turn on AI processing'));
    expect(await screen.findByText('Your choice changed on another device. Review it and try again.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('AI processing is on.')).toBeTruthy());
  });
});
