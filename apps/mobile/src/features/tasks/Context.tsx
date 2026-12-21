import { uuid } from 'expo';
import { useState } from 'react';
import { Button, MetaText, Notice, SectionTitle, Surface, TextField } from '../../components/ui';
import { useApi } from '../api/useApi';
import { describeError } from '../api/errors';
import type { Api } from '../api/client';

type Data = Awaited<ReturnType<Api['context']>>;
type Entry = Data['profile']['goals'][number];
type List = Data['lists'][number];
type Choice = { goal_id?: string; list_id?: string; consequence?: string };

export function Context({ selection, change }: { selection?: Choice; change?: (fields: Choice) => void }) {
  const api = useApi();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [zone, setZone] = useState('');
  const [gap, setGap] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [item, setItem] = useState<Entry | List | null>(null);
  const [kind, setKind] = useState<'goals' | 'responsibilities' | 'lists'>('lists');
  const [confirm, setConfirm] = useState(false);

  function reset() {
    setItem(null); setName(''); setDescription(''); setConfirm(false);
  }
  async function run(action?: (a: Api) => Promise<unknown>) {
    if (!api || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (action) { await action(api); setNotice('Saved.'); reset(); }
      const next = await api.context();
      setData(next);
      setZone(next.profile.timezone);
      setGap(String(next.profile.planning_gap_minutes));
    } catch (e) { setError(describeError(e)); }
    finally { setBusy(false); }
  }
  const label = selection ? 'Goal, list and consequences' : 'Planning profile and lists';
  if (!data) return <>
    <Button kind="secondary" label={label} disabled={busy || !api} onPress={() => void run()} />
    {error ? <Notice tone="error">{error}</Notice> : null}
    {selection?.consequence ? <MetaText>{selection.consequence}</MetaText> : null}
  </>;
  const { profile, lists } = data;
  const close = <Button kind="secondary" label="Close options" disabled={busy} onPress={() => { reset(); setData(null); setError(''); }} />;
  if (selection && change) return <Surface>
    <SectionTitle>Goal</SectionTitle>
    <Button label="No goal" kind={selection.goal_id ? 'secondary' : 'primary'} onPress={() => change({ goal_id: '' })} />
    {profile.goals.filter(g => g.active || g.id === selection.goal_id).map(g =>
      <Button key={g.id} label={g.title} kind={selection.goal_id === g.id ? 'primary' : 'secondary'} onPress={() => change({ goal_id: g.id })} />)}
    <SectionTitle>List</SectionTitle>
    {lists.filter(l => !l.archived_at || l.id === selection.list_id).map(l =>
      <Button key={l.id} label={l.name} kind={(selection.list_id ? selection.list_id === l.id : l.is_inbox) ? 'primary' : 'secondary'} onPress={() => change({ list_id: l.id })} />)}
    <TextField nativeID="impact" label="What happens if this is missed?" value={selection.consequence ?? ''} onChangeText={consequence => change({ consequence })} />
    <MetaText>Save the task to keep these choices.</MetaText>
    {close}
  </Surface>;

  function saveEntry(remove = false) {
    if (!name.trim() && !remove) return setError('Enter a name.');
    if (kind === 'lists') {
      const list = item && 'name' in item ? item : null;
      if (remove && list) {
        const inbox = lists.find(l => l.is_inbox);
        if (!inbox || list.is_inbox) return;
        return void run(a => a.removeList(list, inbox));
      }
      return void run(a => a.saveList(name.trim(), list));
    }
    const entries = profile[kind].filter(e => e.id !== item?.id);
    if (!remove) entries.push({ id: item?.id ?? uuid.v4(), title: name.trim(), description: description.trim() || null, active: true });
    void run(a => a.saveProfile(profile.version, { [kind]: entries }));
  }
  return <Surface>
    <SectionTitle>Planning profile</SectionTitle>
    <MetaText>Keep the profile and phone time zones aligned. Mobile times use your phone clock.</MetaText>
    <TextField label="Time zone (e.g. Europe/Istanbul)" nativeID="zone" value={zone} onChangeText={setZone} />
    <TextField label="Break between tasks (0–60 minutes)" nativeID="gap" value={gap} keyboardType="numeric" onChangeText={setGap} />
    <Button label="Save planning preferences" disabled={busy || !zone.trim() || !/^\d{1,2}$/.test(gap) || Number(gap)>60}
      onPress={() => void run(a => a.saveProfile(profile.version, { timezone: zone.trim(), planning_gap_minutes: Number(gap) }))} />
    {(['lists','goals','responsibilities'] as const).map(k => <Button key={k} label={'Manage ' + k} disabled={busy}
      kind={kind === k ? 'primary' : 'secondary'} onPress={() => { reset(); setKind(k); }} />)}
    {(kind === 'lists' ? lists.filter(l => !l.is_inbox) : profile[kind].filter(e => e.active)).map(e =>
      <Button key={e.id} label={'Edit: ' + ('name' in e ? e.name : e.title)} kind="secondary" disabled={busy}
        onPress={() => { reset(); setItem(e); setName('name' in e ? e.name : e.title); setDescription('description' in e ? e.description ?? '' : ''); }} />)}
    <TextField label="Name" nativeID="entry-name" value={name} onChangeText={setName} editable={!busy} />
    {kind !== 'lists' ? <TextField label="Description" nativeID="entry-description" value={description} onChangeText={setDescription} editable={!busy} /> : null}
    <Button label={item ? 'Save entry' : 'Add entry'} disabled={busy} onPress={() => saveEntry()} />
    {item ? <>
      <Button kind="secondary" label={confirm ? (kind === 'lists' ? 'Confirm delete and move tasks to Inbox' : 'Confirm removal') : 'Remove entry'} disabled={busy} onPress={() => confirm ? saveEntry(true) : setConfirm(true)} />
      <Button kind="secondary" label="Cancel editing" disabled={busy} onPress={reset} />
    </> : null}
    {notice ? <Notice tone="info">{notice}</Notice> : null}
    {error ? <Notice tone="error">{error}</Notice> : null}
    <Button kind="secondary" label="Refresh from server" disabled={busy} onPress={() => { reset(); void run(); }} />
    {close}
  </Surface>;
}
