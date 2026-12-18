import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useIdentity } from '../identity/IdentityContext';
import { DeleteAccountSection } from '../account/DeleteAccountSection';
import { AiConsentPanel } from '../consent/AiConsentPanel';

type Entry = { id: string; title: string; description: string | null; active: boolean };
type Profile = { version: number; timezone: string; planning_gap_minutes: number; goals: Entry[]; responsibilities: Entry[] };
type Kind = 'goals' | 'responsibilities';

export function ProfilePage({ onboarding = false }: { onboarding?: boolean }) {
  const { session } = useIdentity();
  // Remount private form state at the same boundary as the identity session.
  return session ? <ProfileForm key={session.access_token} owner={session.user.id} email={session.user.email} onboarding={onboarding} /> :
    <div className="sh-page"><h1 tabIndex={-1}>Planning profile</h1><p>Sign in to save your goals and planning preferences.</p>
      <Link className="pp-btn pp-btn--primary" to="/sign-in">Sign in</Link></div>;
}

function ProfileForm({ owner, email, onboarding }: { owner: string; email: string | undefined; onboarding: boolean }) {
  const { account } = useIdentity();
  const navigate = useNavigate();
  const loaded = useQuery({ queryKey: [owner, 'planning-profile'], queryFn: () => account.request('/api/v1/me') as Promise<Profile>, retry: false });
  const [draft, setDraft] = useState<Profile>();
  const [gapInput, setGapInput] = useState<string>();
  const timezoneField = useRef<HTMLInputElement>(null);
  const gapField = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const profile = draft ?? loaded.data;
  useEffect(() => { document.title = 'Planning profile · Plan Pal'; }, []);

  function update(kind: Kind, id: string, fields: Partial<Entry>) {
    if (profile) setDraft({ ...profile, [kind]: profile[kind].map(entry => entry.id === id ? { ...entry, ...fields } : entry) });
  }

  async function save(skip = false) {
    if (!profile || saving) return;
    if (!timezoneField.current?.reportValidity() || !gapField.current?.reportValidity()) return;
    setSaving(true); setError(''); setMessage('');
    try {
      const { version, timezone, goals, responsibilities } = profile;
      const planningGap = gapField.current.valueAsNumber;
      const next = await account.request('/api/v1/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_version: version, timezone, planning_gap_minutes: planningGap,
          ...(skip ? {} : { goals, responsibilities }),
        }) }) as Profile;
      setDraft(next);
      setGapInput(undefined);
      await loaded.refetch();
      setMessage('Planning profile saved.');
      if (onboarding) navigate('/today');
    } catch {
      setError('Could not save. Check the time zone and entries. If another session changed your profile, reload the saved version before trying again.');
    } finally { setSaving(false); }
  }

  function submit(event: FormEvent) { event.preventDefault(); void save(); }
  const alert = error || (loaded.isError ? 'Could not load your planning profile.' : '');

  return <div className="sh-page">
    <h1 tabIndex={-1}>{onboarding ? 'Set up your planning profile' : 'Planning profile'}</h1>
    <div>
      <p>Continue for free. Goals and responsibilities are optional. Unclear tasks may need clarification when you skip them.</p>
      <div className="profile-feedback">
        <p role="status" aria-atomic="true">{message || (saving ? 'Saving…' : loaded.isPending ? 'Loading your profile…' : '')}</p>
        <p role="alert" aria-atomic="true" className={alert ? 'sh-banner sh-banner--err' : undefined}>{alert}</p>
      </div>
    </div>
    {alert && <button className="pp-btn" type="button" disabled={saving} onClick={() => { setDraft(undefined); setGapInput(undefined); setError(''); void loaded.refetch(); }}>Reload saved profile</button>}
    {profile && <form className="sh-form" onSubmit={submit} aria-busy={saving}>
      <fieldset className="sh-card" disabled={saving}>
        <legend>Planning preferences</legend>
        <div className="pp-field"><label className="pp-label" htmlFor="profile-timezone">Time zone</label>
          <input ref={timezoneField} id="profile-timezone" className="pp-input" required maxLength={100} value={profile.timezone}
            onChange={event => setDraft({ ...profile, timezone: event.target.value })} />
          <p className="pp-hint">Use a time zone such as Europe/Istanbul or UTC.</p></div>
        <div className="pp-field"><label className="pp-label" htmlFor="profile-gap">Gap between tasks in minutes</label>
          <input ref={gapField} id="profile-gap" className="pp-input" required type="number" min={0} max={60} step={1}
            value={gapInput ?? profile.planning_gap_minutes} onChange={event => setGapInput(event.target.value)} /></div>
      </fieldset>
      {(['goals', 'responsibilities'] as const).map(kind => {
        const activeCount = profile[kind].filter(entry => entry.active).length;
        const singular = kind === 'goals' ? 'goal' : 'responsibility';
        return <fieldset key={kind} className="sh-card" disabled={saving}>
          <legend>{kind === 'goals' ? 'Goals' : 'Responsibilities'}</legend>
          {profile[kind].map((entry, index) => <div key={entry.id} className="pp-field">
            <label className="pp-label" htmlFor={kind + '-' + entry.id}>{singular} {index + 1}</label>
            <input id={kind + '-' + entry.id} className="pp-input" required pattern=".*\S.*" maxLength={120} value={entry.title}
              onChange={event => update(kind, entry.id, { title: event.target.value })} />
            <label className="pp-label" htmlFor={kind + '-' + entry.id + '-description'}>Description for {singular} {index + 1}</label>
            <textarea id={kind + '-' + entry.id + '-description'} className="pp-input" maxLength={2000} value={entry.description ?? ''}
              onChange={event => update(kind, entry.id, { description: event.target.value || null })} />
            <label className="sh-radio"><input type="checkbox" className="pp-check" checked={entry.active} disabled={!entry.active && activeCount >= 5}
              onChange={event => update(kind, entry.id, { active: event.target.checked })} />Active</label>
            <button type="button" className="pp-btn pp-btn--ghost" aria-label={`Remove ${singular} ${index + 1}`}
              onClick={() => setDraft({ ...profile, [kind]: profile[kind].filter(item => item.id !== entry.id) })}>Remove {singular}</button>
          </div>)}
          <button className="pp-btn" type="button" disabled={activeCount >= 5} onClick={() => setDraft({
            ...profile, [kind]: [...profile[kind], { id: crypto.randomUUID(), title: '', description: null, active: true }],
          })}>Add {singular}</button>
          <p className="pp-hint">Up to five active entries.</p>
        </fieldset>;
      })}
      <div className="sh-actions">
        <button className="pp-btn pp-btn--primary" disabled={saving} type="submit">{saving ? 'Saving…' : onboarding ? 'Save and continue for free' : 'Save planning profile'}</button>
        {onboarding && <button className="pp-btn pp-btn--ghost" type="button" disabled={saving} onClick={() => { void save(true); }}>Skip goals and responsibilities</button>}
      </div>
    </form>}
    {/* DC-041: the AI-sharing choice can be reviewed and revoked here at any time. */}
    {!onboarding && <AiConsentPanel />}
    {!onboarding && <DeleteAccountSection email={email} />}
  </div>;
}
