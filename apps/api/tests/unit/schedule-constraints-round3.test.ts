// Place in apps/api/tests/unit/ — fixed local Saturday, 2027-02-20.
import { describe, it, expect } from 'vitest';
import { extractScheduleStartScope } from '../../src/modules/ai/chat/schedule-start-window.js';
const scope = (text: string) => extractScheduleStartScope(text, new Date('2027-02-20T12:00:00Z'), 'Asia/Tehran');
describe('independent scheduling constraints, round 3', () => {
  it.each([
    'از -۲ روز دیگه شروع کن',
    'از ۱.۵ روز دیگه شروع کن',
    'از ۱۰۰۱ روز دیگه شروع کن',
    'start in -2 days',
    'start in 1.5 days',
    'start in 1001 days',
    'از فردا به مدت ۰ روز برنامه بچین',
    'از فردا تا 2027-02-30 بچین',
    'از پسفردا تا فردا بچین',
    'از فردا تا پسفردا به مدت ۵ روز برنامه بچین',
    'schedule starting tomorrow until 2027-02-29',
    'از فردا تا دیروز برنامه بچین',
  ])('clarify: %s', text => expect(scope(text)).toMatchObject({kind:'clarification'}));
  it.each(['schedule my tasks tomorrow','schedule all tasks tomorrow'])('retains the requested start: %s', text => expect(scope(text)).toMatchObject({kind:'resolved',startAfterDays:1}));
  it('does not turn before Friday into a Friday start', () => expect(scope('کارامو قبل از جمعه بچین')).not.toMatchObject({kind:'resolved',startAfterDays:6}));
  it('preserves an end-only constraint without inventing a start', () => {
    expect(scope('کارامو تا جمعه بچین')).toMatchObject({kind:'none', endAfterDays:6});
  });
  it('accepts one day at offset 30', () => expect(scope('start in 30 days for 1 day')).toMatchObject({kind:'resolved',startAfterDays:30,durationDays:1}));
  it('counts local dates over an actual DST change', () => {
    expect(extractScheduleStartScope('start from 2027-03-15',new Date('2027-03-14T04:30:00Z'),'America/New_York')).toMatchObject({kind:'resolved',startAfterDays:2});
  });
});
