CREATE TYPE "UserRole" AS ENUM ('user', 'support', 'admin');
CREATE TYPE "UserStatus" AS ENUM ('active', 'suspended');
CREATE TYPE "PlanBillingInterval" AS ENUM ('month', 'year', 'lifetime');
CREATE TYPE "SubscriptionStatus" AS ENUM ('active', 'trialing', 'past_due', 'canceled', 'expired');
CREATE TYPE "BillingPaymentStatus" AS ENUM ('pending', 'succeeded', 'failed', 'refunded');

ALTER TABLE "User"
  ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'user',
  ADD COLUMN "status" "UserStatus" NOT NULL DEFAULT 'active';

CREATE TABLE "Plan" (
  "id" UUID NOT NULL,
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "description" TEXT,
  "amountMinor" INTEGER NOT NULL DEFAULT 0,
  "currency" VARCHAR(3) NOT NULL DEFAULT 'EUR',
  "billingInterval" "PlanBillingInterval" NOT NULL DEFAULT 'month',
  "intervalCount" INTEGER NOT NULL DEFAULT 1,
  "dailyAiRequests" INTEGER NOT NULL DEFAULT 10,
  "maxActiveGoals" INTEGER NOT NULL DEFAULT 3,
  "maxActiveProjects" INTEGER NOT NULL DEFAULT 2,
  "maxActiveTasks" INTEGER NOT NULL DEFAULT 100,
  "maxActiveRoutines" INTEGER NOT NULL DEFAULT 5,
  "features" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "isPublic" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Plan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Plan_amountMinor_nonnegative" CHECK ("amountMinor" >= 0),
  CONSTRAINT "Plan_intervalCount_positive" CHECK ("intervalCount" > 0),
  CONSTRAINT "Plan_dailyAiRequests_nonnegative" CHECK ("dailyAiRequests" >= 0),
  CONSTRAINT "Plan_maxActiveGoals_valid" CHECK ("maxActiveGoals" >= -1),
  CONSTRAINT "Plan_maxActiveProjects_valid" CHECK ("maxActiveProjects" >= -1),
  CONSTRAINT "Plan_maxActiveTasks_valid" CHECK ("maxActiveTasks" >= -1),
  CONSTRAINT "Plan_maxActiveRoutines_valid" CHECK ("maxActiveRoutines" >= -1)
);
CREATE UNIQUE INDEX "Plan_code_key" ON "Plan"("code");
CREATE INDEX "Plan_isActive_isPublic_sortOrder_idx" ON "Plan"("isActive", "isPublic", "sortOrder");

CREATE TABLE "Subscription" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "planId" UUID NOT NULL,
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'active',
  "currentPeriodStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "currentPeriodEnd" TIMESTAMP(3),
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "canceledAt" TIMESTAMP(3),
  "cancelReason" VARCHAR(500),
  "provider" VARCHAR(32) NOT NULL DEFAULT 'system',
  "providerCustomerId" VARCHAR(160),
  "providerSubscriptionId" VARCHAR(160),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Subscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Subscription_period_valid" CHECK ("currentPeriodEnd" IS NULL OR "currentPeriodEnd" > "currentPeriodStart")
);
CREATE INDEX "Subscription_userId_status_createdAt_idx" ON "Subscription"("userId", "status", "createdAt");
CREATE INDEX "Subscription_planId_status_idx" ON "Subscription"("planId", "status");
CREATE INDEX "Subscription_currentPeriodEnd_status_idx" ON "Subscription"("currentPeriodEnd", "status");
CREATE INDEX "User_status_createdAt_idx" ON "User"("status", "createdAt");
CREATE INDEX "User_role_status_idx" ON "User"("role", "status");
CREATE UNIQUE INDEX "Subscription_one_current_per_user" ON "Subscription"("userId") WHERE "status" IN ('active', 'trialing', 'past_due');

CREATE TABLE "BillingPayment" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "subscriptionId" UUID,
  "planId" UUID,
  "provider" VARCHAR(32) NOT NULL,
  "providerReference" VARCHAR(180),
  "idempotencyKey" VARCHAR(128) NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "status" "BillingPaymentStatus" NOT NULL DEFAULT 'pending',
  "description" VARCHAR(255),
  "paidAt" TIMESTAMP(3),
  "refundedAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingPayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BillingPayment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "BillingPayment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "BillingPayment_amountMinor_nonnegative" CHECK ("amountMinor" >= 0)
);
CREATE UNIQUE INDEX "BillingPayment_idempotencyKey_key" ON "BillingPayment"("idempotencyKey");
CREATE UNIQUE INDEX "BillingPayment_provider_providerReference_key" ON "BillingPayment"("provider", "providerReference");
CREATE INDEX "BillingPayment_userId_createdAt_idx" ON "BillingPayment"("userId", "createdAt");
CREATE INDEX "BillingPayment_status_createdAt_idx" ON "BillingPayment"("status", "createdAt");

CREATE TABLE "BillingWebhookEvent" (
  "id" UUID NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "eventId" VARCHAR(180) NOT NULL,
  "eventType" VARCHAR(120) NOT NULL,
  "payloadHash" VARCHAR(64) NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "processingError" VARCHAR(120),
  CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillingWebhookEvent_provider_eventId_key" ON "BillingWebhookEvent"("provider", "eventId");
CREATE INDEX "BillingWebhookEvent_receivedAt_idx" ON "BillingWebhookEvent"("receivedAt");
CREATE INDEX "BillingWebhookEvent_processedAt_idx" ON "BillingWebhookEvent"("processedAt");

-- A default free tier is provisioned for existing and newly registered users.
INSERT INTO "Plan" (
  "id", "code", "name", "description", "amountMinor", "currency", "billingInterval",
  "intervalCount", "dailyAiRequests", "maxActiveGoals", "maxActiveProjects", "maxActiveTasks",
  "maxActiveRoutines", "features", "isActive", "isPublic", "sortOrder", "updatedAt"
) VALUES (
  '00000000-0000-7000-8000-000000000001', 'free', 'Free', 'Starter access for personal planning', 0,
  'EUR', 'lifetime', 1, 10, 3, 2, 100, 5,
  '{"calendar":true,"goals":true,"projects":true,"routines":true,"aiAssistant":true}'::jsonb,
  true, true, 0, CURRENT_TIMESTAMP
);

INSERT INTO "Subscription" (
  "id", "userId", "planId", "status", "currentPeriodStart", "provider", "updatedAt"
)
SELECT gen_random_uuid(), u."id", '00000000-0000-7000-8000-000000000001'::uuid, 'active', CURRENT_TIMESTAMP, 'system', CURRENT_TIMESTAMP
FROM "User" u
WHERE NOT EXISTS (
  SELECT 1 FROM "Subscription" s
  WHERE s."userId" = u."id" AND s."status" IN ('active', 'trialing', 'past_due')
);
