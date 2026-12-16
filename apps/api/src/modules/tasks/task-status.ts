import type { TaskStatus } from "../../generated/prisma/client.js";

/** Allowed status changes. Reopening a finished task is allowed on purpose. */
const TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  todo: ["in_progress", "done", "cancelled"],
  in_progress: ["todo", "done", "cancelled"],
  done: ["todo", "in_progress"],
  cancelled: ["todo"],
};

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return from === to || (TRANSITIONS[from]?.includes(to) ?? false);
}
