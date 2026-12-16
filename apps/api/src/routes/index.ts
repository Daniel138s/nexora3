import { Router } from "express";
import { prisma } from "../infrastructure/prisma.js";
import { authenticate } from "../modules/auth/authenticate.js";
import authRoutes from "../modules/auth/auth.routes.js";
import userRoutes from "../modules/users/user.routes.js";
import projectRoutes from "../modules/projects/project.routes.js";
import taskRoutes from "../modules/tasks/task.routes.js";
import myWorkRoutes from "../modules/my-work/my-work.routes.js";
import goalRoutes from "../modules/goals/goal.routes.js";
import scheduleRoutes from "../modules/schedule/schedule.routes.js";
import dashboardRoutes from "../modules/dashboard/dashboard.routes.js";
import aiRoutes from "../modules/ai/ai.routes.js";
import routineRoutes from "../modules/routines/routine.routes.js";
import reminderRoutes from "../modules/reminders/reminder.routes.js";
import focusRoutes from "../modules/focus/focus.routes.js";
import assistantRoutes from "../modules/assistant/assistant.routes.js";
import pushRoutes from "../modules/push/push.routes.js";
import billingRoutes from "../modules/billing/billing.routes.js";
import adminRoutes from "../modules/admin/admin.routes.js";
import workspaceRoutes from "../modules/workspaces/workspace.routes.js";
import documentRoutes from "../modules/documents/document.routes.js";
import analyticsRoutes from "../modules/analytics/analytics.routes.js";
import searchRoutes from "../modules/search/search.routes.js";
import calendarRoutes from "../modules/calendar/calendar.routes.js";
import workflowRoutes from "../modules/workflows/workflow.routes.js";
import notificationRoutes from "../modules/notifications/notification.routes.js";
import { requireAdmin } from "../modules/admin/admin.middleware.js";
import { apiRateLimiter, apiWriteRateLimiter, adminRateLimiter } from "../common/middleware/rate-limit.js";

const router = Router();

// Liveness: the process is up.
router.get("/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "NEXORA API is running",
    timestamp: new Date().toISOString(),
  });
});

// Readiness: the database answers.
router.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ success: true, database: "up" });
  } catch {
    res.status(503).json({ success: false, database: "down" });
  }
});

router.use("/auth", authRoutes);
router.use("/billing", billingRoutes);
router.use("/workspaces", authenticate, apiRateLimiter, apiWriteRateLimiter, workspaceRoutes);
router.use("/documents", authenticate, apiRateLimiter, apiWriteRateLimiter, documentRoutes);
router.use("/analytics", authenticate, apiRateLimiter, analyticsRoutes);
router.use("/search", authenticate, apiRateLimiter, searchRoutes);
router.use("/integrations/calendars", calendarRoutes);
router.use("/workflows", authenticate, apiRateLimiter, apiWriteRateLimiter, workflowRoutes);
router.use("/notifications", authenticate, apiRateLimiter, apiWriteRateLimiter, notificationRoutes);
router.use("/admin", authenticate, requireAdmin, apiRateLimiter, apiWriteRateLimiter, adminRateLimiter, adminRoutes);

// Everything below requires a valid access token.
router.use("/users", authenticate, apiRateLimiter, apiWriteRateLimiter, userRoutes);
router.use("/projects", authenticate, apiRateLimiter, apiWriteRateLimiter, projectRoutes);
router.use("/tasks", authenticate, apiRateLimiter, apiWriteRateLimiter, taskRoutes);
router.use("/my-work", authenticate, apiRateLimiter, apiWriteRateLimiter, myWorkRoutes);
router.use("/goals", authenticate, apiRateLimiter, apiWriteRateLimiter, goalRoutes);
router.use("/schedule", authenticate, apiRateLimiter, apiWriteRateLimiter, scheduleRoutes);
router.use("/routines", authenticate, apiRateLimiter, apiWriteRateLimiter, routineRoutes);
router.use("/reminders", authenticate, apiRateLimiter, apiWriteRateLimiter, reminderRoutes);
router.use("/focus", authenticate, apiRateLimiter, apiWriteRateLimiter, focusRoutes);
router.use("/assistant", authenticate, apiRateLimiter, apiWriteRateLimiter, assistantRoutes);
router.use("/push", authenticate, apiRateLimiter, apiWriteRateLimiter, pushRoutes);
router.use("/dashboard", authenticate, apiRateLimiter, apiWriteRateLimiter, dashboardRoutes);
router.use("/ai", authenticate, apiRateLimiter, apiWriteRateLimiter, aiRoutes);

export default router;
