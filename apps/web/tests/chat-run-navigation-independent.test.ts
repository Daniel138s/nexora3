// Place in apps/web/tests/. Manager-level regressions; not a router or browser E2E.
import { afterEach, expect, it } from 'vitest';
import { resetChatRuns, startChatRun, subscribeChatRun, stopChatRun, getChatRunState } from '@/features/assistant/chat-run-manager';
afterEach(() => resetChatRuns());
const key='u:w:c';
it('a page subscribed before the first send sees the streamed answer', async () => {
  const answers:string[]=[];
  const off=subscribeChatRun(key,s=>answers.push(s.answer));
  try {
    startChatRun({key,conversationId:'c',prompt:'hello',send:async ({onDelta})=>{onDelta('half');}});
    await Promise.resolve();
    expect(answers).toContain('half');
  } finally {off();}
});
it('a newly assigned conversation id can find and stop its ongoing request', async () => {
  let finish!:()=>void;
  const waiting=new Promise<void>(resolve=>{finish=resolve;});
  try {
    startChatRun({key:'u:w:pending',conversationId:null,prompt:'hello',createConversation:async()=>({id:'c'}),send:async({onDelta})=>{onDelta('half');await waiting;}});
    await Promise.resolve();
    expect(getChatRunState(key)).toMatchObject({active:true,answer:'half'});
    expect(stopChatRun(key)).toBe(true);
  } finally {finish();}
});
