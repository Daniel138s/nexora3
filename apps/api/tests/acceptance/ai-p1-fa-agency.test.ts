// Place in apps/api/tests/unit. Offline policy checks, NOT persistence or full-chat evidence.
import { describe, expect, it } from 'vitest';
import { buildDialogueFrame } from '../../src/modules/ai/dialogue-intelligence.js';
import { blocksDraftAuthorization, resolveChatContextIntent, selectChatToolNames } from '../../src/modules/ai/chat-context-router.js';
import { classifySemanticIntent } from '../../src/modules/ai/semantic-intent.js';
import { isDraftToolAuthorized, isApprovalToolAuthorized } from '../../src/modules/ai/ai-tool-authorization.js';

function trace(requestText: string) {
  const messages = [{ role: 'user' as const, content: requestText }];
  const route = resolveChatContextIntent(messages, buildDialogueFrame(messages));
  const ctx = { requestText, intent: classifySemanticIntent(requestText), blockedByUserRestriction: blocksDraftAuthorization(requestText) };
  return { selected: selectChatToolNames(route, requestText).includes('propose_schedule'),
    authorized: isDraftToolAuthorized('propose_schedule', ctx), commit: isApprovalToolAuthorized('commit_schedule', ctx) };
}
describe('FA scheduling: user agency and negation', () => {
  it.each(['نمی‌خوام فردامو بچینی','نمیخوام برنامه فردامو بچینی','باید فردام رو بچینم؟','برنامه فردامو چطور بچینم؟','می‌خوام خودم فردامو بچینم'])('no persistent proposal: %s', text => {
    expect(trace(text)).toEqual({selected:false,authorized:false,commit:false});
  });
  it.each(['فردامو بچین','کارامو برای فردا زمان‌بندی کن'])('proposal only: %s', text => {
    expect(trace(text)).toEqual({selected:true,authorized:true,commit:false});
  });
  it.each(['صبح','برای صبح','صبخ'])('no standalone approval authority: %s', requestText => {
    const intent = classifySemanticIntent('من شنبه هفته دیگه ساعت 8 تا 10 جلسه دارم بزارش تو برنامم صبح');
    expect(isApprovalToolAuthorized('commit_schedule', {intent,requestText,blockedByUserRestriction:blocksDraftAuthorization(requestText)})).toBe(false);
  });
});
