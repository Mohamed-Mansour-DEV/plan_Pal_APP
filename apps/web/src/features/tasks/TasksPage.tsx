import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../../components/Modal';
import { useShell } from '../../shell/ShellContext';
import { useIdentity } from '../identity/IdentityContext';
import { json, useLists } from './data';
import type { List, Task } from './model';
import { TaskEditor } from './TaskEditor';

function ListTools({ list, items }: { list?: List | undefined; items: List[] }) {
  const { account } = useIdentity();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function update(method: string, fields: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const path = '/api/v1/lists';
      if (method === 'POST') {
        const created = await account.request(path, json(method, fields)) as List;
        navigate('/lists/' + created.id);
      } else if (list) {
        const url = path + '/' + list.id;
        if (method === 'DELETE') {
          const target = items.find(l => l.id === fields.target);
          if (!target) throw new Error();
          await account.request(url + '?expected_version=' + list.version + '&target_list_id=' + target.id +
            '&expected_target_version=' + target.version, { method });
          navigate('/tasks');
        } else {
          await account.request(url, json(method, { expected_version: list.version, ...fields }));
          if (fields.archived_at) navigate('/tasks');
        }
      }
    } catch { setError('Could not update lists. Check the name and try again.'); }
    finally { setBusy(false); void cache.invalidateQueries({ queryKey: ['tasks'] }); }
  }
  return <details className="task-tools"><summary>{list ? 'Manage list' : 'New list'}</summary>
    <fieldset disabled={busy}>
      <form className="sh-actions" onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void update(list ? 'PATCH' : 'POST', { name: String(data.get('name')).trim(), sort_order: Number(data.get('order')) });
      }}>
        <label>List name<input className="pp-input" name="name" required maxLength={80} defaultValue={list?.name} /></label>
        <label>Sort order<input className="pp-input" name="order" type="number" min={0} required defaultValue={list?.sort_order ?? items.length} /></label>
        <button className="pp-btn">{list ? 'Save list' : 'Create list'}</button>
      </form>
      {list && !list.is_inbox && <>
        <button className="pp-btn" onClick={() => void update('PATCH', { archived_at: list.archived_at ? null : new Date().toISOString() })}>
          {list.archived_at ? 'Restore list' : 'Archive list'}</button>
        <form className="sh-actions" onSubmit={e => {
          e.preventDefault();
          void update('DELETE', { target: new FormData(e.currentTarget).get('target') });
        }}>
          <label>Move tasks to<select className="pp-input" name="target" required defaultValue="">
            <option value="">Choose destination</option>
            {items.filter(l => !l.archived_at && l.id !== list.id).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select></label>
          <button className="pp-btn">Move tasks and delete list</button>
        </form>
      </>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </details>;
}

export function TasksPage({ listId }: { listId?: string | undefined }) {
  const { session, account } = useIdentity();
  const { openAddTask } = useShell();
  const lists = useLists();
  const list = lists.data?.items?.find(l => l.id === listId);
  const [selected, select] = useState<string>();
  const [search, setSearch] = useState('');
  const tasks = useInfiniteQuery({
    queryKey: ['tasks', session?.user.id, 'page', listId, search],
    initialPageParam: '', enabled: !listId || !!list,
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams();
      if (listId) params.set('list_id', listId);
      if (pageParam) params.set('cursor', pageParam);
      if (search.trim()) params.set('q', search.trim());
      return account.request('/api/v1/tasks?' + params, { signal }) as Promise<{ items: Task[]; nextCursor: string | null }>;
    },
    getNextPageParam: page => page.nextCursor,
  });
  const rows = tasks.data?.pages.flatMap(p => p.items);
  return <div className="sh-page">
    <div className="sh-page-head"><h1 tabIndex={-1}>{list?.name ?? (listId ? 'List' : 'Tasks')}</h1>
      {!list?.archived_at && <button className="pp-btn" onClick={openAddTask}>New task</button>}
    </div>
    {lists.data && (!listId || list) && <ListTools key={listId} items={lists.data.items} list={list} />}
    {listId && !list && !lists.isPending && <p role="alert">List unavailable.</p>}
    <input className="pp-input" type="search" aria-label="Search tasks" placeholder="Search tasks" maxLength={200}
      value={search} onChange={e => setSearch(e.target.value)} />
    {tasks.isError && <p role="alert">Could not load tasks. <button className="pp-btn" onClick={() => void tasks.refetch()}>Try again</button></p>}
    {rows?.length === 0 && <p>{search ? 'No matching tasks.' : 'No tasks yet. Add a task to get started.'}</p>}
    <div>{rows?.map(task => <button className="task-row" key={task.id} onClick={() => select(task.id)}>
      <span>{task.title}</span><small>{[task.status === 'completed' && 'Completed', task.duration_minutes && task.duration_minutes + ' min',
        task.classification_status === 'manual_required' && 'Manual priority'].filter(Boolean).join(' · ')}</small>
    </button>)}</div>
    {tasks.hasNextPage && <button className="pp-btn" onClick={() => void tasks.fetchNextPage()}>Load more</button>}
    <Modal title="Task details" open={!!selected} variant="drawer" onClose={() => select(undefined)}>
      <TaskEditor id={selected} close={() => select(undefined)} />
    </Modal>
  </div>;
}
