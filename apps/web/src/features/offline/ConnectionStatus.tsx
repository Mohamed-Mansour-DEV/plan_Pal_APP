import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '../../components/Parts';
import { useIdentity } from '../identity/IdentityContext';
import { findNewTaskDraft } from '../tasks/drafts';
import { connection, useConnection } from './connection';

const clock = (time: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(time);

/**
 * Tells a signed-in person that they are offline, and after the connection returns points to a task
 * draft that was never added. It never sends anything itself (DC-039).
 */
export function ConnectionStatus({ editing, review }: { /** The Add task form is open. */ editing: boolean; review: (listId: string) => void }) {
  const { account, session } = useIdentity();
  const cache = useQueryClient();
  const { online, answeredAt, reconnects } = useConnection();
  const [checking, setChecking] = useState(false);
  const owner = session?.user.id;

  useEffect(() => {
    if (!owner) return;
    connection.setProbe(() => account.request('/api/v1/me'));
    const lost = () => connection.failed();
    const back = () => void connection.check();
    window.addEventListener('offline', lost);
    window.addEventListener('online', back);
    return () => {
      connection.setProbe(null);
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', back);
    };
  }, [account, owner]);

  // Everything on screen may be old after a break, so load it again once.
  const seen = useRef(reconnects);
  useEffect(() => {
    if (seen.current === reconnects) return;
    seen.current = reconnects;
    void cache.invalidateQueries();
  }, [cache, reconnects]);

  if (!owner) return null;
  if (!online) {
    const check = async () => { setChecking(true); await connection.check(); setChecking(false); };
    return <div className="sh-connection"><Banner kind="warn" action={
      <button type="button" className="pp-btn" disabled={checking} onClick={() => void check()}>{checking ? 'Checking…' : 'Check again'}</button>}>
      You are offline. {answeredAt !== null && `What you see was loaded before ${clock(answeredAt)} and may be out of date. `}
      Saving, planning and commands need a connection. A new task you type stays in this tab as a draft until you add it.
    </Banner></div>;
  }
  const draft = !editing && reconnects > 0 ? findNewTaskDraft(owner) : null;
  if (!draft) return null;
  return <div className="sh-connection"><Banner kind="info" action={
    <button type="button" className="pp-btn" onClick={() => review(draft.listId)}>Review draft</button>}>
    You are back online. The task draft “{draft.title || 'Untitled'}” has not been added.
  </Banner></div>;
}
