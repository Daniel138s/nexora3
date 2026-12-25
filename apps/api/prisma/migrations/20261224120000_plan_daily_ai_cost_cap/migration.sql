-- AI daily cost budget (v18.63): per-plan cost cap in micro-USD; 0 = unlimited.
ALTER TABLE "Plan" ADD COLUMN "dailyAiCostMicrosUsd" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Plan" ADD CONSTRAINT "Plan_dailyAiCostMicrosUsd_nonnegative" CHECK ("dailyAiCostMicrosUsd" >= 0);
