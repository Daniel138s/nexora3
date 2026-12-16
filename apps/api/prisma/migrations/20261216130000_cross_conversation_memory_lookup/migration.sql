-- Supports bounded newest-first scans of user-authored excerpts across chats.
CREATE INDEX "AiConversationMessage_role_createdAt_id_idx"
ON "AiConversationMessage"("role", "createdAt", "id");
