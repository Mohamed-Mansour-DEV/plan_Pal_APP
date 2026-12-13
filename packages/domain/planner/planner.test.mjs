import { expect, it } from 'vitest';
import { plan } from './index.ts';
import { localWeekBounds } from '../../../apps/api/src/modules/domain/time.ts';

const at = (time, us = '000001') => '2027-01-05T' + time + ':00.' + us + 'Z';
const slot = (a,b) => ({ start_at: at(a), end_at: at(b) });
const task = (id, quadrant = 'Q1', patch = {}) => ({
  id, quadrant, duration_minutes: 30, created_at: at('06:00'), due_at: null, ...patch,
});
const block = (id,a,b,source = 'auto',locked = false) =>
  ({ id, task_id: id, owner_id: 'owner', version: 1, source, locked, ...slot(a,b) });
const fixture = (tasks, patch = {}) => plan({
  from: at('08:00'), to: at('18:00'), now: at('07:00'), gapMinutes: 10,
  tasks, availability: [slot('08:00','18:00')], blocks: [], ...patch,
});

it('matches fixed bytes including first fit before and after protected blocks', () => {
  const manual = Object.freeze(block('m','08:40','09:10','manual'));
  const locked = Object.freeze(block('l','10:00','11:00','auto',true));
  const actual = fixture([task('b'),task('a'),task('l'),task('m'),task('c')],
    { blocks: [locked,manual], replan_task_ids: ['l','m'] });
  const placement = (id,a,b) => ({ id, task_id: id, ...slot(a,b), explanation: 'Q1: earliest available 30-minute slot.' });
  expect(JSON.stringify(actual)).toBe(JSON.stringify({
    placements: [placement('a','08:00','08:30'),placement('b','09:20','09:50'),placement('c','11:10','11:40')],
    unchanged_blocks: [manual,locked], unplaced: [],
    warnings: ['Kept locked or manual block l for task l.','Kept locked or manual block m for task m.'],
  }));
});

it('orders by quadrant, due instant (null last), creation microsecond and ID regardless of input order', () => {
  const tasks = [task('z','Q2',{ due_at: at('17:00') }),task('c'),task('b'),task('a'),
    task('x','Q1',{ created_at: at('06:00','000000') }),
    task('d','Q1',{ due_at: at('17:00') }),task('e','Q1',{ due_at: at('17:00','000000') })];
  const output = fixture(tasks);
  expect(output.placements.map(p => p.id)).toEqual(['e','d','x','a','b','c','z']);
  expect(JSON.stringify(fixture(tasks.reverse()))).toBe(JSON.stringify(output));
});

it('shows actionable exclusions and independently opts Q3 and Q4 in', () => {
  const tasks = [task('a',null),task('b','Q2',{duration_minutes:null}),task('c','Q3'),task('d','Q4')];
  const result = fixture(tasks);
  expect(result.placements).toEqual([]);
  expect(result.unplaced.map(t => [t.task_id,t.reason])).toEqual([
    ['b','missing_duration'],['c','excluded_quadrant'],['d','excluded_quadrant'],['a','needs_clarification']]);
  for (const t of result.unplaced) expect(t.explanation.length).toBeGreaterThan(10);
  expect(fixture(tasks,{ include_Q3:true }).placements.map(p => p.id)).toEqual(['c']);
  expect(fixture(tasks,{ include_Q4:true }).placements.map(p => p.id)).toEqual(['d']);
  expect(fixture(tasks,{ include_Q3:true,include_Q4:true }).placements.map(p => p.id)).toEqual(['c','d']);
});

it('never spans touching windows, never schedules in the past and resets gaps at boundaries', () => {
  const availability = [slot('08:00','08:20'),slot('08:20','08:40')];
  expect(fixture([task('a')],{availability}).unplaced[0].reason).toBe('insufficient_contiguous_time');
  expect(fixture([task('a')],{availability,now:at('08:40')}).unplaced[0].reason).toBe('no_availability');
  const result = fixture([task('a','Q1',{duration_minutes:20})],{availability,blocks:[block('b','08:00','08:20')]});
  expect(result.placements[0]).toMatchObject(slot('08:20','08:40'));
});

it('honors clipped ranges, configured gaps and exact deadlines without consuming a rejected slot', () => {
  const tasks = [task('a','Q1',{due_at:at('09:50','000000')}),task('b','Q1',{due_at:at('09:50')}),task('c')];
  const result = fixture(tasks,{ from:at('09:01'),to:at('10:30'),gapMinutes:20,blocks:[block('d','08:30','09:00')] });
  expect(result.placements).toMatchObject([{id:'b',...slot('09:20','09:50')}]);
  expect(result.unplaced.map(t => t.reason)).toEqual(['deadline_infeasible','insufficient_contiguous_time']);
  expect(fixture(tasks,{now:at('09:15'),gapMinutes:0}).placements[1]).toMatchObject(slot('09:45','10:15'));
});

it('preserves default blocks and reserves deselected or infeasible moves', () => {
  const blocks = [block('a','08:40','09:10')];
  expect(fixture([task('a')],{blocks}).unchanged_blocks).toEqual(blocks);
  const options = {blocks,replan_task_ids:['a']};
  const moved = fixture([task('a'),task('b')],options);
  expect(moved.placements).toMatchObject([slot('08:00','08:30'),slot('09:20','09:50')]);
  expect(moved.unchanged_blocks).toEqual([]);
  expect(fixture([task('a')],{...options,availability:[]}).unchanged_blocks).toEqual(blocks);
});

it('clips to the 167-hour local spring week and uses elapsed time across the DST jump', () => {
  const range = localWeekBounds(new Date('2027-03-14T12:00Z'),'America/New_York');
  expect(range).toEqual({from:'2027-03-08T05:00:00.000Z',to:'2027-03-15T04:00:00.000Z'});
  const now = '2027-03-14T06:45:00Z';
  const result = fixture([task('a'),task('b')],{ ...range,now,availability:[
    { start_at:now,end_at:'2027-03-14T07:15:00Z' },
    { start_at:'2027-03-15T03:45:00Z',end_at:'2027-03-15T05:00:00Z' },
  ] });
  expect(result.placements.map(p => p.end_at)).toEqual(['2027-03-14T07:15:00.000000Z']);
});
