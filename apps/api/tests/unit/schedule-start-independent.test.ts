// Copy to apps/api/tests/unit/schedule-start-independent.test.ts
import {describe, it, expect} from 'vitest';
import {resolveScheduleStart} from '../../src/modules/ai/chat/schedule-start-window.js';
const now = new Date('2027-02-20T12:00:00Z');
const resolve = (text: string) => resolveScheduleStart(text, now, 'Asia/Tehran');
describe('independent schedule start role checks', () => {
  it.each([
    ['کارهای امروزمو از پسفردا بچین', 2],
    ['کارهای دیروزمو از فردا بچین', 1],
    ['schedule my tasks due Friday starting tomorrow', 1],
    ['کارامو تا جمعه بچین', null],
    ['برای امروز فقط گزارش بده و از 2027-02-30 شروع کن', 'clarify'],
    ['از ۳۱ روز دیگه شروع کن', 'clarify'],
    ['start in 31 days', 'clarify'],
    ['از 2027/02/30 شروع کن', 'clarify'],
  ] as const)('%s', (text, expected) => expect(resolve(text)).toBe(expected));
  it('does not drop an explicit offset when duration is also present', () => {
    expect([20,'clarify']).toContain(resolve('از ۲۰ روز دیگه به مدت ۱۴ روز برنامه بچین'));
  });
});
