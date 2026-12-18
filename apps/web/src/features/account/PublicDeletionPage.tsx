import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  confirmationKey, confirmPublicDeletion, fragmentToken, readDeletionReceipt, receiptStateText, requestPublicDeletion,
  type DeletionReceipt, type PublicResult,
} from './deletion';

export type PublicDeletionMode = 'request' | 'confirm' | 'receipt';

const failureText: Record<Exclude<PublicResult<unknown>, { ok: true }>['reason'], string> = {
  invalid: 'This link is invalid or has expired. Request a new link from the account deletion page.',
  used: 'This link was already used. Open the status link from your email to check the request.',
  limited: 'Too many requests. Wait a few minutes and try again.',
  unavailable: 'Account deletion is unavailable right now. Try again later.',
};

/** What deletion covers and keeps. Shared by the public page and the in-app section. */
export function DeletionTerms() {
  return <>
    <p>Deleting your account signs you out on every device and permanently deletes your profile, goals, responsibilities, tasks, plans, schedules and classification history. It cannot be undone.</p>
    <p>Encrypted backups can hold your data until they expire under the service backup schedule. If a backup is ever restored, the deletion is applied again, so your account does not come back.</p>
    <p>We keep a deletion record with no name, email or content: a receipt number, its dates and the deleted row counts. Deleting your Plan Pal account does not cancel a subscription bought through an app store; manage that in your store account.</p>
  </>;
}

/** Reads and removes the fragment token once, so it does not stay in the address bar or history. */
function useFragmentToken() {
  const [token] = useState(() => fragmentToken(window.location.hash));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, []);
  return token;
}

function Receipt({ receipt }: { receipt: DeletionReceipt }) {
  return <dl className="deletion-receipt">
    <dt>Receipt</dt><dd>{receipt.receipt_id}</dd>
    <dt>Status</dt><dd>{receiptStateText[receipt.state]}</dd>
    <dt>Requested</dt><dd>{new Date(receipt.requested_at).toLocaleString()}</dd>
    {receipt.completed_at && <><dt>Completed</dt><dd>{new Date(receipt.completed_at).toLocaleString()}</dd></>}
  </dl>;
}

export function PublicDeletionPage({ mode }: { mode: PublicDeletionMode }) {
  useEffect(() => { document.title = 'Delete your account · Plan Pal'; }, []);
  return <main className="identity-page">
    <a className="brand" href="/" aria-label="Plan Pal home">Plan Pal</a>
    <section className="identity-panel" aria-labelledby="deletion-title">
      <p className="eyebrow">ACCOUNT DELETION</p>
      {mode === 'request' ? <RequestForm /> : mode === 'confirm' ? <Confirm /> : <ReceiptStatus />}
    </section>
  </main>;
}

function RequestForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    const result = await requestPublicDeletion(email);
    setBusy(false);
    if (result.ok) { setSent(true); setEmail(''); } else setError(failureText[result.reason === 'invalid' ? 'unavailable' : result.reason]);
  }
  return <>
    <h1 id="deletion-title">Delete your account</h1>
    <p className="intro">You can also delete your account in the app under Account. If you cannot sign in, request deletion here. We email a confirmation link to the account address. Nothing is deleted until you open it and confirm.</p>
    <DeletionTerms />
    {sent ? <p role="status" className="notice">If the request is eligible, verification instructions will be sent. Check your email; the link works for 30 minutes.</p> :
      <form onSubmit={(event) => { void submit(event); }}>
        <label>Account email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Email me a confirmation link'}</button>
      </form>}
  </>;
}

function Confirm() {
  const token = useFragmentToken();
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<DeletionReceipt>();
  const [error, setError] = useState(token ? '' : failureText.invalid);
  const heading = useRef<HTMLHeadingElement>(null);
  async function confirm() {
    if (!token || busy) return;
    setBusy(true); setError('');
    const result = await confirmPublicDeletion(token, confirmationKey(window.sessionStorage, token));
    setBusy(false);
    if (result.ok) { setReceipt(result.value); heading.current?.focus(); } else setError(failureText[result.reason]);
  }
  if (receipt) return <>
    <h1 id="deletion-title" ref={heading} tabIndex={-1}>{receipt.state === 'completed' ? 'Your account was deleted' : 'Deletion is in progress'}</h1>
    <Receipt receipt={receipt} />
    <p role="status" className="notice">{receipt.state === 'completed' ? 'You have been signed out everywhere. Keep the status link from your email to check this receipt later.'
      : 'Your account can no longer be used. Deletion finishes automatically; use the status link from your email to check it.'}</p>
  </>;
  return <>
    <h1 id="deletion-title" ref={heading} tabIndex={-1}>Confirm account deletion</h1>
    <DeletionTerms />
    {error && <p role="alert" className="error">{error}</p>}
    {token ? <button type="button" disabled={busy} onClick={() => { void confirm(); }}>{busy ? 'Deleting…' : 'Permanently delete my account'}</button>
      : <Link className="text-button" to="/delete-account">Request a new link</Link>}
  </>;
}

function ReceiptStatus() {
  const token = useFragmentToken();
  const [params] = useSearchParams();
  const id = params.get('id') ?? '';
  const [result, setResult] = useState<PublicResult<DeletionReceipt>>();
  useEffect(() => {
    let live = true;
    if (!token) { setResult({ ok: false, reason: 'invalid' }); return; }
    void readDeletionReceipt(id, token).then(value => { if (live) setResult(value); });
    return () => { live = false; };
  }, [id, token]);
  return <>
    <h1 id="deletion-title">Deletion request status</h1>
    {!result ? <p role="status">Loading the request…</p> : result.ok ? <Receipt receipt={result.value} /> : <p role="alert" className="error">{failureText[result.reason]}</p>}
  </>;
}
