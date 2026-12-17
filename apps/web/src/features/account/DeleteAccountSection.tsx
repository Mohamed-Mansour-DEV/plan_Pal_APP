import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useIdentity } from '../identity/IdentityContext';
import { ApiError } from '../identity/session';
import { authClient, authEvents, authStorage, authStorageKey, reauthenticate } from '../identity/client';
import { signOutOnDevice } from '../identity/logout';
import { isReceipt } from './deletion';
import { DeletionTerms } from './PublicDeletionPage';

/** DC-040 in-app deletion: a fresh password sign-in, then one confirmed request. */
export function DeleteAccountSection({ email }: { email: string | undefined }) {
  const { account } = useIdentity();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !email || !confirmed) return;
    setBusy(true); setError('');
    let proof: string;
    try { proof = await reauthenticate(email, password); }
    catch { setBusy(false); setPassword(''); setError('Your password could not be confirmed. Nothing was deleted.'); return; }
    setPassword('');
    try {
      const receipt = await account.request('/api/v1/account/deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reauthentication_token: proof, idempotency_key: key }) });
      if (!isReceipt(receipt)) throw new Error('Invalid receipt.');
      // The server has revoked every session; clear this device's account data too.
      authEvents.signOut();
      account.signOut();
      try { if (authClient) await signOutOnDevice(authClient.auth, () => authStorage.removeItem(`${authStorageKey}-code-verifier`)); } catch { /* already revoked */ }
      navigate('/account-deleted', { replace: true, state: { state: receipt.state } });
    } catch (failure) {
      setBusy(false);
      setError(failure instanceof ApiError && failure.status === 503
        ? 'Account deletion is unavailable right now. Nothing was deleted. Try again later.'
        : failure instanceof ApiError || failure instanceof Error && failure.message === 'Invalid receipt.'
          ? 'Your account could not be deleted. Try again later.'
          : 'Your session ended. Sign in again to delete your account.');
    }
  }

  return <section className="sh-card" aria-labelledby="delete-account-title">
    <h2 id="delete-account-title">Delete account</h2>
    {!open ? <>
      <p>Permanently delete your Plan Pal account and all of its data.</p>
      <button className="pp-btn" type="button" onClick={() => setOpen(true)}>Delete account…</button>
    </> : <form className="sh-form" onSubmit={(event) => { void submit(event); }} aria-busy={busy}>
      <DeletionTerms />
      <div className="pp-field"><label className="pp-label" htmlFor="delete-password">Enter your password to confirm it is you</label>
        <input id="delete-password" className="pp-input" type="password" autoComplete="current-password" required maxLength={256}
          value={password} disabled={busy} onChange={event => setPassword(event.target.value)} /></div>
      <label className="sh-radio"><input type="checkbox" className="pp-check" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)} />I understand this permanently deletes my account and data</label>
      {error && <p role="alert" className="sh-banner sh-banner--err">{error}</p>}
      <div className="sh-actions">
        <button className="pp-btn pp-btn--primary" type="submit" disabled={busy || !confirmed || !email}>{busy ? 'Deleting…' : 'Permanently delete account'}</button>
        <button className="pp-btn pp-btn--ghost" type="button" disabled={busy} onClick={() => { setOpen(false); setPassword(''); setConfirmed(false); setError(''); }}>Cancel</button>
      </div>
    </form>}
  </section>;
}

export function AccountDeletedPage() {
  const state = (useLocation().state as { state?: string } | null)?.state;
  return <main className="identity-page">
    <a className="brand" href="/" aria-label="Plan Pal home">Plan Pal</a>
    <section className="identity-panel" aria-labelledby="deleted-title">
      <p className="eyebrow">ACCOUNT DELETION</p>
      <h1 id="deleted-title">{state === 'processing' ? 'Deletion is in progress' : 'Your account was deleted'}</h1>
      <p role="status" className="notice">{state === 'processing'
        ? 'Your account can no longer be used. Deletion finishes automatically. A status link is sent to your email when email is configured.'
        : 'You have been signed out on every device and your data has been deleted. A status link is sent to your email when email is configured.'}</p>
    </section>
  </main>;
}
