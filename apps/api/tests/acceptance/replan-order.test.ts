import { expect, it } from 'vitest';
import { planSchedule, type PlannerInput } from '../../src/modules/schedule/planner.js';

const at = (hour: number) => new Date(Date.UTC(2026, 10, 2, hour));
const work = {id:'a', title:'Research', priority:'medium' as const, dueAt:null, estimatedMinutes:60, splitAllowed:true};
const base: PlannerInput = {
  now:at(6), timezone:'UTC', availability:[{weekday:1,start:'09:00',end:'16:00'}],
  busy:[], bufferMinutes:0, maxDailyMinutes:480, tasks:[work], horizonDays:0,
};
const existing = {id:'block',taskId:'a',title:work.title,startsAt:at(15),endsAt:at(16),createdByAI:true};

it('waits for the locked final chunk, not just the newly planned remainder', () => {
  const result = planSchedule({...base, replanning:{existingBlocks:[{...existing,lockedByUser:true}]},
    tasks:[work,{...work,id:'b',title:'Publish',dependencies:[{id:'a',title:work.title,status:'todo'}]}]});
  expect(result.blocks.filter(b=>b.taskId==='a')).toHaveLength(2);
  expect(result.blocks.some(b=>b.taskId==='b')).toBe(false);
  expect(result.unscheduled.map(t=>t.taskId)).toEqual(['b']);
});

it('relaxes a late preference when the task needs both free windows', () => {
  const result = planSchedule({...base, tasks:[{...work,estimatedMinutes:120}],busy:[{start:at(10),end:at(15)}],
    replanning:{existingBlocks:[existing]}});
  expect(result.unscheduled).toEqual([]);
  expect(result.blocks.map(b=>[b.startsAt,b.endsAt])).toEqual([[at(9),at(10)],[at(15),at(16)]]);
});

it('does not relax daily capacity to fit both windows', () => {
  const result = planSchedule({...base, tasks:[{...work,estimatedMinutes:120}],maxDailyMinutes:90,
    replanning:{existingBlocks:[existing]}});
  expect(result.blocks).toEqual([]);
  expect(result.unscheduled).toHaveLength(1);
});
