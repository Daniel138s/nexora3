import { expect, it } from 'vitest';
import { analyzeUserUtterance, isExplicitSchedulePlanDirective } from '../../src/modules/ai/user-utterance.js';

it.each(['لازم نیست امروزمو بچینی', 'نمی‌خواهم کارهای فردا را زمان‌بندی کنید', 'قرار نیست برنامه فردامو بچینی'])('declines scheduling: %s', text => {
  expect(analyzeUserUtterance(text).mode).toBe('negated');
  expect(isExplicitSchedulePlanDirective(text)).toBe(false);
});
it.each(['کارامو برای فردا زمان‌بندی کنم؟','چگونه برنامه امروز را بچینم؟','کارای امروزمو خودم تنظیم می‌کنم'])('speaker is the actor: %s', text => {
  expect(isExplicitSchedulePlanDirective(text)).toBe(false);
  expect(analyzeUserUtterance(text).mode).not.toBe('command');
});
it.each(['میشه برنامه فردامو بچینی؟','کارهای امروز رو زمان‌بندی کنید','امروزمو خودم می‌چینم، فردامو بچین'])('accepts delegated action: %s', text => {
  expect(isExplicitSchedulePlanDirective(text)).toBe(true);
});
