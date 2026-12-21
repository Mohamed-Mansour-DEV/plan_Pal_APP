import { createApi } from '../features/api/client';
import { readDraft } from '../features/offline/draft';
import { parseMinute, localMinute } from '../features/planner/time';

it('moves tasks to the versioned inbox on list deletion and reloads the profile', async () => {
  const inbox = { id:'inbox', version:4, archived_at:null, name:'Inbox', is_inbox:true };
  const list = { ...inbox, id:'school', is_inbox:false, version:7 };
  const request = jest.fn(async (path: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') return null;
    return path.endsWith('/me') ? { version:3, goals:[], responsibilities:[] } : { items:[inbox,list] };
  });
  const api = createApi(request);
  const result = await api.context();
  await api.removeList(result.lists[1]!, result.lists[0]!);
  expect(request).toHaveBeenCalledWith('/api/v1/lists/school?expected_version=7&target_list_id=inbox&expected_target_version=4', {method:'DELETE'});
  await api.saveProfile(result.profile.version, {planning_gap_minutes:10});
  expect(JSON.parse(String(request.mock.calls[3]![1]?.body))).toEqual({expected_version:3,planning_gap_minutes:10});
});
it('keeps task context across draft restoration and validates real calendar dates', () => {
  const draft = {title:'Exam', notes:'', duration:'60', deadline:'2030-01-03 09:15', key:'one', attemptedAt:null, goal_id:'study', list_id:'school', consequence:'Miss exam'};
  expect(readDraft(draft)).toEqual(draft);
  expect(localMinute(parseMinute(draft.deadline))).toBe(draft.deadline);
  expect(parseMinute('2030-02-29 09:15')).toBeNull();
});
