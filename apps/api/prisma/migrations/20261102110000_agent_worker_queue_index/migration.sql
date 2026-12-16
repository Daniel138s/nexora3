-- Supports the global FIFO scan used by independent Agent Worker processes.
CREATE INDEX "AgentRun_status_createdAt_idx" ON "AgentRun"("status", "createdAt");
