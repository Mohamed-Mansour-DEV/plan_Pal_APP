import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, LoadingRows } from '../../components/Parts';
import { useIdentity } from '../identity/IdentityContext';
import { ApiError } from '../identity/session';
import { allowsAiSharing, readConsent, writeConsent, type Consent } from './api';
import { AI_DISCLOSURE } from './disclosure';

/**
 * DC-041: the AI-sharing disclosure with an explicit on/off choice. Shown in the planning profile
 * and in place of a paid AI feature until the user agrees. It never asks for the microphone.
 */
export function AiConsentPanel({ onChange, headingLevel = 2 }: { onChange?: (allowed: boolean) => void; headingLevel?: 2 | 3 }) {
  const { account, session } = useIdentity();
  const owner = session?.user.id;
  const cache = useQueryClient();
  const key = [owner, 'consent'];
  const loaded = useQuery({ queryKey: key, queryFn: () => readConsent(account), retry: false, enabled: Boolean(owner) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const allowed = allowsAiSharing(loaded.data);
  const Heading = headingLevel === 2 ? 'h2' : 'h3';

  async function choose(next: boolean) {
    if (!loaded.data || saving) return;
    setSaving(true); setError('');
    try {
      const saved = await writeConsent(account, loaded.data, next);
      cache.setQueryData<Consent>(key, saved);
      onChange?.(allowsAiSharing(saved));
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        await loaded.refetch();
        setError('Your choice changed on another device. Review it and try again.');
      } else setError(reason instanceof ApiError && reason.detail || 'Your choice could not be saved. Check your connection and try again.');
    } finally { setSaving(false); }
  }

  return <section className="pp-card ai-consent" aria-labelledby="ai-consent-title" data-testid="ai-consent">
    <Heading id="ai-consent-title">{AI_DISCLOSURE.title}</Heading>
    <p>{AI_DISCLOSURE.summary}</p>
    <ul>{AI_DISCLOSURE.points.map(point => <li key={point}>{point}</li>)}</ul>
    {loaded.isPending ? <LoadingRows /> : loaded.isError ? <Banner kind="err" action={<button type="button" className="pp-btn" onClick={() => void loaded.refetch()}>Try again</button>}>
      Your AI processing choice could not be loaded.
    </Banner> : <>
      <p data-testid="ai-consent-state" role="status">{allowed ? 'AI processing is on.' : loaded.data?.ai_sharing ? 'This notice has changed. Review it and turn AI processing on again to keep using AI features.' : 'AI processing is off. No AI requests are sent.'}</p>
      <div className="sh-actions">
        {allowed
          ? <button type="button" className="pp-btn" disabled={saving} aria-busy={saving} onClick={() => void choose(false)}>Turn off AI processing</button>
          : <button type="button" className="pp-btn pp-btn--primary" disabled={saving} aria-busy={saving} onClick={() => void choose(true)}>Agree and turn on AI processing</button>}
      </div>
    </>}
    {error && <Banner kind="err">{error}</Banner>}
  </section>;
}
