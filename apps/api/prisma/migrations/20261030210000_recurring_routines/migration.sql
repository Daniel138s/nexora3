CREATE TYPE "RoutineFrequency" AS ENUM ('daily', 'weekly', 'monthly');
CREATE TYPE "RoutineOccurrenceStatus" AS ENUM ('planned', 'completed', 'skipped', 'missed');

CREATE TABLE "Routine" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "frequency" "RoutineFrequency" NOT NULL,
  "interval" INTEGER NOT NULL DEFAULT 1,
  "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "dayOfMonth" INTEGER,
  "startDate" DATE NOT NULL,
  "endDate" DATE,
  "timeOfDay" TEXT,
  "durationMinutes" INTEGER NOT NULL DEFAULT 30,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Routine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Routine_interval_check" CHECK ("interval" BETWEEN 1 AND 52),
  CONSTRAINT "Routine_durationMinutes_check" CHECK ("durationMinutes" BETWEEN 1 AND 720),
  CONSTRAINT "Routine_dayOfMonth_check" CHECK ("dayOfMonth" IS NULL OR "dayOfMonth" BETWEEN 1 AND 31),
  CONSTRAINT "Routine_weekdays_check" CHECK ("weekdays" <@ ARRAY[0,1,2,3,4,5,6]::INTEGER[]),
  CONSTRAINT "Routine_weekly_requires_weekday_check" CHECK ("frequency" <> 'weekly' OR cardinality("weekdays") > 0),
  CONSTRAINT "Routine_timeOfDay_check" CHECK ("timeOfDay" IS NULL OR "timeOfDay" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT "Routine_date_range_check" CHECK ("endDate" IS NULL OR "endDate" >= "startDate")
);

CREATE TABLE "RoutineOccurrence" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "routineId" UUID NOT NULL,
  "occurrenceDate" DATE NOT NULL,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "status" "RoutineOccurrenceStatus" NOT NULL DEFAULT 'planned',
  "completedAt" TIMESTAMP(3),
  "skippedAt" TIMESTAMP(3),
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RoutineOccurrence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RoutineOccurrence_time_range_check" CHECK (("startsAt" IS NULL AND "endsAt" IS NULL) OR ("startsAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "endsAt" > "startsAt"))
);

ALTER TABLE "ScheduleBlock" ADD COLUMN "routineOccurrenceId" UUID;
CREATE UNIQUE INDEX "ScheduleBlock_routineOccurrenceId_key" ON "ScheduleBlock"("routineOccurrenceId");
CREATE UNIQUE INDEX "RoutineOccurrence_routineId_occurrenceDate_key" ON "RoutineOccurrence"("routineId", "occurrenceDate");
CREATE INDEX "Routine_userId_isActive_startDate_idx" ON "Routine"("userId", "isActive", "startDate");
CREATE INDEX "RoutineOccurrence_userId_occurrenceDate_status_idx" ON "RoutineOccurrence"("userId", "occurrenceDate", "status");
CREATE INDEX "RoutineOccurrence_routineId_occurrenceDate_idx" ON "RoutineOccurrence"("routineId", "occurrenceDate");

ALTER TABLE "Routine" ADD CONSTRAINT "Routine_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RoutineOccurrence" ADD CONSTRAINT "RoutineOccurrence_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RoutineOccurrence" ADD CONSTRAINT "RoutineOccurrence_routineId_fkey"
  FOREIGN KEY ("routineId") REFERENCES "Routine"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ScheduleBlock" ADD CONSTRAINT "ScheduleBlock_routineOccurrenceId_fkey"
  FOREIGN KEY ("routineOccurrenceId") REFERENCES "RoutineOccurrence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
