-- Agent Center can now pause for a user clarification and resume the same durable mission.
ALTER TYPE "AgentRunStatus" ADD VALUE IF NOT EXISTS 'waiting_input';
