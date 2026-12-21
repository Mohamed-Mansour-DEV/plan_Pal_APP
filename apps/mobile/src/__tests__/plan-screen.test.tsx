import { Slot } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import PlanScreen from '../../app/(tabs)/plan';
import { ApiError } from '../features/identity/session';

const mockApi = {
  freeTimes: jest.fn(),
  addTime: jest.fn(),
  addFreeHours: jest.fn(),
  listSchedule: jest.fn(),
  listTasks: jest.fn(),
  proposePlan: jest.fn(),
  applyPlan: jest.fn(),
};
jest.mock('../features/api/useApi', () => ({ useApi: () => mockApi }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

function Shell() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <Slot />
    </SafeAreaProvider>
  );
}

async function renderPlan() {
  return renderRouter({ _layout: Shell, index: PlanScreen });
}

const proposal = {
  id: 'p1',
  version: 4,
  placements: [
    { id: 'a', task_id: 't1', start_at: '2026-12-17T09:00:00.000Z', end_at: '2026-12-17T09:30:00.000Z', explanation: 'Urgent and important.' },
    { id: 'b', task_id: 't2', start_at: '2026-12-17T10:00:00.000Z', end_at: '2026-12-17T10:45:00.000Z', explanation: '' },
  ],
  unplaced: [{ task_id: 't3', reason: 'NO_TIME', explanation: 'No free slot this week.' }],
  warnings: ['Your availability is empty on Sunday.'],
  expires_at: '2026-12-17T12:00:00.000Z',
};

beforeEach(() => {
  Object.values(mockApi).forEach((fn) => fn.mockReset());
  mockApi.listSchedule.mockResolvedValue({ items: [], schedule_version: 1 });
  mockApi.listTasks.mockResolvedValue({
    items: [
      { id: 't1', title: 'Write report' },
      { id: 't2', title: 'Pay rent' },
      { id: 't3', title: 'Clean garage' },
    ],
    nextCursor: null,
  });
});

describe('plan screen', () => {
  it('loads the next week and follows the task cursor for agenda titles', async () => {
    mockApi.listTasks.mockResolvedValueOnce({items:[], nextCursor:'page2'}).mockResolvedValue({items:[{ id:'t1', title:'From second page' }], nextCursor:null});
    mockApi.listSchedule.mockResolvedValue({schedule_version:2, items:[{id:'s', task_id:'t1', start_at:proposal.placements[0]!.start_at, end_at:proposal.placements[0]!.end_at}]});
    await renderPlan();
    expect(await screen.findByText(/From second page/)).toBeTruthy();
    expect(mockApi.listTasks).toHaveBeenCalledWith(expect.objectContaining({cursor:'page2'}));
    const initial = mockApi.listSchedule.mock.calls[0][0];
    await fireEvent.press(screen.getByRole('button', {name:'Next week'}));
    await waitFor(() => expect(mockApi.listSchedule).toHaveBeenCalledTimes(2));
    expect(Date.parse(mockApi.listSchedule.mock.calls[1][0].from)).toBe(Date.parse(initial.to) + 1);
  });

  it('replans automatic tasks only and respects independent quadrant choices', async () => {
    mockApi.listSchedule.mockResolvedValue({ schedule_version: 8, items:
      ['auto', 'manual', 'auto'].map((source, i) => ({ source, task_id: 't' + (i+1), locked: i === 2,
        id: String(i), start_at: proposal.placements[0]!.start_at, end_at: proposal.placements[0]!.end_at })) });
    mockApi.proposePlan.mockResolvedValue(proposal);
    await renderPlan();
    await fireEvent.press(await screen.findByRole('button', { name: 'Replan unlocked automatic tasks' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Include Q3' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Plan my week' }));
    expect(mockApi.proposePlan).toHaveBeenCalledWith(expect.objectContaining({ include_Q3: true, include_Q4: false, replan_task_ids: ['t1'] }));
  });

  it('recovers from missing availability without automatically applying the plan', async () => {
    mockApi.proposePlan.mockResolvedValueOnce({ ...proposal, placements: [], unplaced: [
      { task_id: 't1', reason: 'no_availability', explanation: 'Add availability.' },
    ] }).mockResolvedValueOnce(proposal);
    await renderPlan();
    await fireEvent.press(await screen.findByRole('button', { name: 'Plan my week' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Save 18:00–21:00 and plan' }));
    expect(await screen.findByText('Keep: Write report')).toBeTruthy();
    expect(mockApi.addFreeHours).toHaveBeenCalledWith(expect.any(Object), 18, 21);
    expect(mockApi.applyPlan).not.toHaveBeenCalled();
  });

  it('shows the scheduled blocks with their task titles', async () => {
    mockApi.listSchedule.mockResolvedValue({
      items: [{ id: 'blk', task_id: 't1', start_at: '2026-12-17T09:00:00.000Z', end_at: '2026-12-17T09:30:00.000Z', source: 'auto', locked: false, version: 1, owner_id: 'o' }],
      schedule_version: 2,
    });
    await renderPlan();
    expect(await screen.findByText(/Write report/)).toBeTruthy();
    expect(screen.queryByText('Nothing scheduled')).toBeNull();
  });

  it('says so when nothing is scheduled', async () => {
    await renderPlan();
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
  });

  it('reviews a proposal and applies only the placements that were kept', async () => {
    mockApi.proposePlan.mockResolvedValue(proposal);
    mockApi.applyPlan.mockResolvedValue(undefined);
    await renderPlan();
    await screen.findByText('Nothing scheduled');

    await fireEvent.press(screen.getByRole('button', { name: 'Plan my week' }));
    expect(await screen.findByText('Proposed plan')).toBeTruthy();
    expect(screen.getByText('Your availability is empty on Sunday.')).toBeTruthy();
    expect(screen.getByText('Clean garage: No free slot this week.')).toBeTruthy();
    expect(mockApi.proposePlan).toHaveBeenCalledWith(expect.objectContaining({ include_Q3: false, include_Q4: false }));

    // Skip "Pay rent", then apply.
    await fireEvent.press(screen.getByRole('checkbox', { name: /Pay rent/ }));
    expect(await screen.findByText('Skip: Pay rent')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Apply selected' }));

    await waitFor(() => expect(mockApi.applyPlan).toHaveBeenCalledTimes(1));
    const [applied, ids, key] = mockApi.applyPlan.mock.calls[0] as [typeof proposal, string[], string];
    expect(applied.id).toBe('p1');
    expect(ids).toEqual(['a']);
    expect(key.length).toBeGreaterThan(10);
    expect(await screen.findByText('Plan applied. 1 task scheduled.')).toBeTruthy();
    expect(screen.queryByText('Proposed plan')).toBeNull();
  });

  it('discarding a proposal saves nothing', async () => {
    mockApi.proposePlan.mockResolvedValue(proposal);
    await renderPlan();
    await screen.findByText('Nothing scheduled');
    await fireEvent.press(screen.getByRole('button', { name: 'Plan my week' }));
    await screen.findByText('Proposed plan');
    await fireEvent.press(screen.getByRole('button', { name: 'Discard plan' }));
    await waitFor(() => expect(screen.queryByText('Proposed plan')).toBeNull());
    expect(mockApi.applyPlan).not.toHaveBeenCalled();
  });

  it('keeps the proposal and explains a stale plan', async () => {
    mockApi.proposePlan.mockResolvedValue(proposal);
    mockApi.applyPlan.mockRejectedValue(new ApiError('stale', 409, 'STALE_PROPOSAL', null));
    await renderPlan();
    await screen.findByText('Nothing scheduled');
    await fireEvent.press(screen.getByRole('button', { name: 'Plan my week' }));
    await screen.findByText('Proposed plan');
    await fireEvent.press(screen.getByRole('button', { name: 'Apply selected' }));
    expect(await screen.findByText('This suggestion is out of date. Start again.')).toBeTruthy();
  });

  it('cannot apply with nothing selected', async () => {
    mockApi.proposePlan.mockResolvedValue({ ...proposal, placements: [proposal.placements[0]!], unplaced: [], warnings: [] });
    await renderPlan();
    await screen.findByText('Nothing scheduled');
    await fireEvent.press(screen.getByRole('button', { name: 'Plan my week' }));
    await screen.findByText('Proposed plan');
    await fireEvent.press(screen.getByRole('checkbox', { name: /Write report/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply selected' }).props.accessibilityState.disabled).toBe(true));
  });
});
