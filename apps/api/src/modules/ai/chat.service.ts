/**
 * Public compatibility facade for the AI chat service.
 * Implementations live under ./chat and existing imports remain unchanged.
 */
export type { ChatMessage, ChatRequest } from "./chat/index.js";
export { conversationTitle, createConversation, listConversations, renameConversation, deleteConversation, listConversationMessages, chat, listActions, approveAction, rejectAction } from "./chat/index.js";
