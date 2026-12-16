"use client";

import { Bot, Check, Plus, Send, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Spinner } from "@/components/ui/feedback";
import { Badge, Button } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import {
  useApproveAction,
  useChat,
  useConversationMessages,
  useConversations,
  useCreateConversation,
  useRejectAction,
} from "@/features/ai/queries";
import type { PendingAction, StoredChatMessage } from "@/lib/api/types";
import { cn } from "@/lib/cn";
import { useLanguage } from "@/components/i18n/language-provider";
import { localizeActionSummary } from "@/lib/ai/i18n";
import { AssistantMessage } from "./assistant-message";

type Message = { role: "user" | "assistant"; content: string; actions?: PendingAction[] };

const SUGGESTIONS_EN = ["What should I focus on today?", "Show my overdue tasks", "How am I doing on my goals?"];
const SUGGESTIONS_FA = ["امروز روی چه کاری تمرکز کنم؟", "کارهای عقب‌افتاده‌ام را نشان بده", "وضعیت پیشرفتم در هدف‌ها چطور است؟"];

function toMessages(items: StoredChatMessage[]): Message[] {
  return items.map(({ role, content, actions }) => ({ role, content, ...(actions.length ? { actions } : {}) }));
}

/** Persisted chat. Each conversation is owned by the signed-in user. */
export function AssistantChat() {
  const toast = useToast();
  const { t, locale } = useLanguage();
  const chat = useChat();
  const approve = useApproveAction();
  const reject = useRejectAction();
  const conversations = useConversations();
  const createConversation = useCreateConversation();
  const suggestions = locale === "fa" ? SUGGESTIONS_FA : SUGGESTIONS_EN;
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streamText, setStreamText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const didInitialSelect = useRef(false);
  const activeConversationIdRef = useRef<string | null>(null);
  activeConversationIdRef.current = activeConversationId;
  const storedMessages = useConversationMessages(activeConversationId);

  useEffect(() => {
    if (didInitialSelect.current || !conversations.data) return;
    didInitialSelect.current = true;
    if (conversations.data[0]) setActiveConversationId(conversations.data[0].id);
  }, [conversations.data]);

  useEffect(() => {
    setMessages([]);
  }, [activeConversationId]);

  useEffect(() => {
    if (activeConversationId && storedMessages.data) setMessages(toMessages(storedMessages.data));
  }, [activeConversationId, storedMessages.data]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, chat.isPending, streamText]);

  function send(text: string) {
    const content = text.trim();
    if (!content || chat.isPending || createConversation.isPending) return;
    setMessages((all) => [...all, { role: "user", content }]);
    setInput("");

    const submit = (conversationId: string) => {
      setStreamText("");
      chat.mutate(
        { conversationId, message: content, onDelta: (delta) => { if (activeConversationIdRef.current === conversationId) setStreamText((text) => text + delta); } },
        {
          onSuccess: (result) => {
            setStreamText("");
            if (activeConversationIdRef.current === conversationId) {
              setMessages((all) => [...all, { role: "assistant", content: result.reply, actions: result.pendingActions }]);
            }
          },
          onError: (error) => {
            setStreamText("");
            toast.error(error);
            // The user message is deliberately kept: the API persists it before
            // contacting the model, so a provider outage must not erase context.
            void conversations.refetch();
          },
        },
      );
    };

    if (activeConversationId) {
      submit(activeConversationId);
      return;
    }

    // Create the conversation first so its ID is known even when the provider
    // fails after the user message has been safely persisted.
    createConversation.mutate(undefined, {
      onSuccess: (conversation) => {
        setActiveConversationId(conversation.id);
        submit(conversation.id);
      },
      onError: (error) => {
        setMessages((all) => all.slice(0, -1));
        setInput(content);
        toast.error(error);
      },
    });
  }

  function startNewConversation() {
    if (createConversation.isPending || chat.isPending) return;
    createConversation.mutate(undefined, {
      onSuccess: (conversation) => {
        setActiveConversationId(conversation.id);
        setMessages([]);
      },
      onError: (error) => toast.error(error),
    });
  }

  function patchAction(updated: PendingAction) {
    setMessages((all) => all.map((message) => message.actions
      ? { ...message, actions: message.actions.map((action) => action.id === updated.id ? updated : action) }
      : message));
  }

  return (
    <section className="assistant-chat-layout" aria-label={t("گفتگو با دستیار هوشمند", "AI assistant conversation")}>
      <div className="assistant-chat">
        <div className="assistant-chat-head">
          <span>NEXORA</span>
          <button type="button" onClick={startNewConversation} disabled={createConversation.isPending || chat.isPending || messages.length === 0}>
            {createConversation.isPending ? <Spinner /> : <Plus size={15} />} {t("گفتگوی جدید", "New chat")}
          </button>
        </div>
        <div className="assistant-chat-scroll">
          <div className="assistant-chat-content">
            {storedMessages.isFetching && messages.length === 0 && activeConversationId && (
              <div className="assistant-conversation-loading"><Spinner /> {t("در حال بازیابی گفتگو...", "Loading conversation...")}</div>
            )}
            {messages.length === 0 && !storedMessages.isFetching && (
              <div className="assistant-chat-empty">
                <div className="assistant-chat-empty-icon"><Bot size={21} strokeWidth={1.7} /></div>
                <h2>{t("چه کاری از دستم برمی‌آید؟", "What can I help you with?")}</h2>
                <p>{t("دربارهٔ وظایف، هدف‌ها یا برنامهٔ روزت بپرس.", "Ask about your tasks, goals, or daily plan.")}</p>
                <div className="assistant-suggestions">
                  {suggestions.map((suggestion) => (
                    <button key={suggestion} type="button" onClick={() => send(suggestion)} disabled={chat.isPending || createConversation.isPending}>{suggestion}</button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message, index) => (
              <div key={`${message.role}-${index}`} className={cn("assistant-chat-row", message.role === "user" ? "assistant-chat-row-user" : "assistant-chat-row-ai")}>
                {message.role === "user" ? (
                  <div className="assistant-user-bubble">{message.content}</div>
                ) : (
                  <article className="assistant-ai-message">
                    <div className="assistant-ai-mark" aria-hidden="true"><Bot size={17} strokeWidth={1.8} /></div>
                    <div className="assistant-ai-body">
                      <AssistantMessage content={message.content} />
                      {message.actions?.map((action) => (
                        <div key={action.id} className="assistant-action-review">
                          <div className="assistant-action-copy">
                            <p>{t("نیازمند تأیید تو", "Your approval needed")}</p>
                            <div>{localizeActionSummary(action.summary, t)}</div>
                          </div>
                          {action.status === "pending" ? (
                            <div className="flex flex-wrap gap-2">
                              <Button className="px-3 py-2 text-xs" disabled={approve.isPending} onClick={() => approve.mutate(action.id, {
                                onSuccess: (result) => {
                                  patchAction(result);
                                  if (result.status === "failed") toast.failure(t("تغییر اعمال نشد؛ ممکن است دیگر معتبر نباشد.", "The change could not be applied. It may no longer be valid."));
                                  else if (result.status === "executed") toast.success(t("تغییر با موفقیت اعمال شد.", "Change applied successfully."));
                                },
                                onError: (error) => toast.error(error),
                              })}><Check size={14} /> {t("تأیید تغییر", "Approve change")}</Button>
                              <Button variant="secondary" className="px-3 py-2 text-xs" disabled={reject.isPending} onClick={() => reject.mutate(action.id, { onSuccess: patchAction, onError: (error) => toast.error(error) })}><X size={14} /> {t("رد", "Reject")}</Button>
                            </div>
                          ) : (
                            <Badge tone={action.status === "executed" ? "ok" : action.status === "failed" ? "bad" : action.status === "executing" ? "warn" : "neutral"}>
                              {action.status === "executed" ? t("اعمال‌شده", "Applied") : action.status === "failed" ? t("ناموفق", "Failed") : action.status === "executing" ? t("در حال اجرا", "Executing") : t("ردشده", "Rejected")}
                            </Badge>
                          )}
                        </div>
                      ))}
                    </div>
                  </article>
                )}
              </div>
            ))}

            {chat.isPending && (
              <div className="assistant-chat-row assistant-chat-row-ai">
                <div className="assistant-ai-message">
                  <div className="assistant-ai-mark" aria-hidden="true"><Bot size={17} strokeWidth={1.8} /></div>
                  {streamText ? (
                    <div className="assistant-ai-body" aria-live="polite"><AssistantMessage content={streamText} /></div>
                  ) : (
                    <div className="assistant-thinking"><Spinner /> {t("در حال فکر کردن...", "Thinking...")}</div>
                  )}
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        </div>

        <form onSubmit={(event: FormEvent) => { event.preventDefault(); send(input); }} className="assistant-composer-wrap">
          <div className="assistant-composer">
            <input
              aria-label={t("پیام", "Message")}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              maxLength={8000}
              placeholder={t("پیامت را بنویس...", "Message NEXORA...")}
              disabled={chat.isPending || createConversation.isPending}
            />
            <button type="submit" disabled={chat.isPending || createConversation.isPending || !input.trim()} aria-label={t("ارسال", "Send message")}>
              <Send size={17} />
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
