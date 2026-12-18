import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { BodyText, Button, Notice, SectionTitle, Surface } from '../../components/ui';
import { ApiError } from '../identity/session';
import { useTheme } from '../../theme/useTheme';
import { AI_DISCLOSURE, AI_SHARING_DOCUMENT_VERSION } from './disclosure';

export type Consent = {
  owner_id: string;
  version: number;
  ai_sharing: boolean;
  document_version: string;
  granted_at: string | null;
  revoked_at: string | null;
};

/** The signed-in account's API call (AccountSession.request). */
export type ApiRequest = (path: string, init?: RequestInit) => Promise<unknown>;

/** True only for a grant of the notice this app shows; an older grant must be renewed. */
export const allowsAiSharing = (consent: Consent | null) =>
  Boolean(consent?.ai_sharing && consent.document_version === AI_SHARING_DOCUMENT_VERSION);

/**
 * DC-041: the AI-sharing disclosure with an explicit on/off choice, stored on the server
 * (GET/PATCH /api/v1/consents). It never asks for the microphone: that permission is separate.
 */
export function AiConsentSection({ request }: { request: ApiRequest }) {
  const theme = useTheme();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const load = useCallback(async () => {
    setState('loading');
    setError(null);
    try {
      const loaded = (await request('/api/v1/consents')) as Consent;
      if (mounted.current) { setConsent(loaded); setState('ready'); }
    } catch {
      if (mounted.current) setState('failed');
    }
  }, [request]);
  useEffect(() => { void load(); }, [load]);

  async function choose(aiSharing: boolean) {
    if (!consent || state === 'saving') return;
    setState('saving');
    setError(null);
    try {
      const saved = (await request('/api/v1/consents', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_version: consent.version, ai_sharing: aiSharing, document_version: AI_SHARING_DOCUMENT_VERSION }),
      })) as Consent;
      if (mounted.current) { setConsent(saved); setState('ready'); }
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof ApiError && reason.status === 409) {
        await load();
        setError('Your choice changed on another device. Review it and try again.');
        return;
      }
      setState('ready');
      setError((reason instanceof ApiError && reason.detail) || 'Your choice could not be saved. Check your connection and try again.');
    }
  }

  const allowed = allowsAiSharing(consent);
  return (
    <Surface>
      <SectionTitle>{AI_DISCLOSURE.title}</SectionTitle>
      <BodyText>{AI_DISCLOSURE.summary}</BodyText>
      <View style={{ gap: theme.space[1] }} testID="ai-consent-points">
        {AI_DISCLOSURE.points.map((point) => (
          <BodyText key={point}>{`• ${point}`}</BodyText>
        ))}
      </View>
      {state === 'loading' ? <Notice tone="info">Loading your AI processing choice…</Notice> : null}
      {state === 'failed' ? (
        <>
          <Notice tone="error">Your AI processing choice could not be loaded.</Notice>
          <Button label="Try again" kind="secondary" onPress={() => void load()} />
        </>
      ) : null}
      {consent && (state === 'ready' || state === 'saving') ? (
        <>
          <Notice tone="info">
            {allowed
              ? 'AI processing is on.'
              : consent.ai_sharing
                ? 'This notice has changed. Review it and turn AI processing on again to keep using AI features.'
                : 'AI processing is off. No AI requests are sent.'}
          </Notice>
          {allowed ? (
            <Button label="Turn off AI processing" kind="secondary" disabled={state === 'saving'} onPress={() => void choose(false)} />
          ) : (
            <Button label="Agree and turn on AI processing" disabled={state === 'saving'} onPress={() => void choose(true)} />
          )}
        </>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Surface>
  );
}
