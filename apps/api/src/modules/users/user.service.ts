import { AppError } from "../../common/errors/app-error.js";
import { prisma, type Prisma } from "../../infrastructure/prisma.js";
import type { UpdatePreferencesInput, UpdateProfileInput } from "./user.schema.js";
import { DEFAULT_AVAILABILITY, availabilitySchema, type AvailabilityWindow } from "./availability.js";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  timezone: string;
  role: "user" | "support" | "admin";
  emailVerifiedAt?: Date | null;
  createdAt: Date;
};

export function toPublicUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    role: user.role,
    emailVerified: Boolean(user.emailVerifiedAt),
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    createdAt: user.createdAt,
  };
}

export async function getUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw AppError.notFound("User");
  return toPublicUser(user);
}

export async function updateProfile(userId: string, input: UpdateProfileInput) {
  const data: Prisma.UserUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.timezone !== undefined) data.timezone = input.timezone;

  const user = await prisma.user.update({ where: { id: userId }, data });
  return toPublicUser(user);
}

export type PreferencesDto = {
  locale: string;
  weekStartsOn: number;
  remindersEnabled: boolean;
  morningBriefingEnabled: boolean;
  morningBriefingTime: string;
  eveningReviewEnabled: boolean;
  eveningReviewTime: string;
  maxDailyWorkMinutes: number;
  bufferMinutes: number;
  autoScheduleNewTasks: boolean;
  shareAvailabilityWithWorkspace: boolean;
  availability: AvailabilityWindow[];
};

type AssistantPreferenceFields = {
  morningBriefingEnabled: boolean;
  morningBriefingTime: string;
  eveningReviewEnabled: boolean;
  eveningReviewTime: string;
};

const DEFAULT_ASSISTANT_PREFERENCES: AssistantPreferenceFields = {
  morningBriefingEnabled: false,
  morningBriefingTime: "08:00",
  eveningReviewEnabled: false,
  eveningReviewTime: "20:30",
};

async function readAssistantPreferenceFields(userId: string): Promise<AssistantPreferenceFields> {
  const rows = await prisma.$queryRaw<AssistantPreferenceFields[]>`
    SELECT "morningBriefingEnabled", "morningBriefingTime", "eveningReviewEnabled", "eveningReviewTime"
    FROM "UserPreference" WHERE "userId" = ${userId}::uuid LIMIT 1
  `;
  return rows[0] ?? DEFAULT_ASSISTANT_PREFERENCES;
}

function toPreferencesDto(
  row: {
    locale: string;
    weekStartsOn: number;
    remindersEnabled: boolean;
    maxDailyWorkMinutes: number;
    bufferMinutes: number;
    autoScheduleNewTasks: boolean;
    shareAvailabilityWithWorkspace: boolean;
    availability: unknown;
  },
  assistant: AssistantPreferenceFields = DEFAULT_ASSISTANT_PREFERENCES,
): PreferencesDto {
  const parsed = availabilitySchema.safeParse(row.availability);
  return {
    locale: row.locale,
    weekStartsOn: row.weekStartsOn,
    remindersEnabled: row.remindersEnabled,
    ...assistant,
    maxDailyWorkMinutes: row.maxDailyWorkMinutes,
    bufferMinutes: row.bufferMinutes,
    autoScheduleNewTasks: row.autoScheduleNewTasks,
    shareAvailabilityWithWorkspace: row.shareAvailabilityWithWorkspace,
    availability: parsed.success ? parsed.data : DEFAULT_AVAILABILITY,
  };
}

export async function getPreferences(userId: string): Promise<PreferencesDto> {
  const row = await prisma.userPreference.upsert({
    where: { userId },
    update: {},
    create: { userId, availability: DEFAULT_AVAILABILITY },
  });
  const assistant = await readAssistantPreferenceFields(userId);
  return toPreferencesDto(row, assistant);
}

export async function updatePreferences(userId: string, input: UpdatePreferencesInput) {
  const data: Prisma.UserPreferenceUpdateInput = {};
  if (input.locale !== undefined) data.locale = input.locale;
  if (input.weekStartsOn !== undefined) data.weekStartsOn = input.weekStartsOn;
  if (input.remindersEnabled !== undefined) data.remindersEnabled = input.remindersEnabled;
  if (input.maxDailyWorkMinutes !== undefined) data.maxDailyWorkMinutes = input.maxDailyWorkMinutes;
  if (input.bufferMinutes !== undefined) data.bufferMinutes = input.bufferMinutes;
  if (input.autoScheduleNewTasks !== undefined) data.autoScheduleNewTasks = input.autoScheduleNewTasks;
  if (input.shareAvailabilityWithWorkspace !== undefined) data.shareAvailabilityWithWorkspace = input.shareAvailabilityWithWorkspace;
  if (input.availability !== undefined) data.availability = input.availability;

  const row = await prisma.$transaction(async (tx) => {
    const previous = input.shareAvailabilityWithWorkspace !== undefined
      ? await tx.userPreference.findUnique({ where: { userId }, select: { shareAvailabilityWithWorkspace: true } })
      : null;
    const updated = await tx.userPreference.upsert({
      where: { userId },
      update: data,
      create: {
        userId,
        availability: input.availability ?? DEFAULT_AVAILABILITY,
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
        ...(input.weekStartsOn !== undefined ? { weekStartsOn: input.weekStartsOn } : {}),
        ...(input.remindersEnabled !== undefined ? { remindersEnabled: input.remindersEnabled } : {}),
        ...(input.shareAvailabilityWithWorkspace !== undefined ? { shareAvailabilityWithWorkspace: input.shareAvailabilityWithWorkspace } : {}),
        maxDailyWorkMinutes: input.maxDailyWorkMinutes ?? 360,
        bufferMinutes: input.bufferMinutes ?? 10,
        autoScheduleNewTasks: input.autoScheduleNewTasks ?? false,
      },
    });
    // COALESCE updates only fields present in this PATCH and avoids one settings
    // tab overwriting a different field saved concurrently from another tab.
    await tx.$executeRaw`
      UPDATE "UserPreference"
      SET "morningBriefingEnabled" = COALESCE(${input.morningBriefingEnabled ?? null}, "morningBriefingEnabled"),
          "morningBriefingTime" = COALESCE(${input.morningBriefingTime ?? null}, "morningBriefingTime"),
          "eveningReviewEnabled" = COALESCE(${input.eveningReviewEnabled ?? null}, "eveningReviewEnabled"),
          "eveningReviewTime" = COALESCE(${input.eveningReviewTime ?? null}, "eveningReviewTime")
      WHERE "userId" = ${userId}::uuid
    `;
    const previousSharingEnabled = previous?.shareAvailabilityWithWorkspace ?? false;
    if (input.shareAvailabilityWithWorkspace !== undefined && previousSharingEnabled !== input.shareAvailabilityWithWorkspace) {
      await tx.behaviorEvent.create({
        data: {
          userId,
          eventType: "workspace_availability_sharing_changed",
          subjectType: "user_preference",
          metadata: { enabled: input.shareAvailabilityWithWorkspace, previousEnabled: previousSharingEnabled },
        },
      });
    }
    return updated;
  });
  const assistant = await readAssistantPreferenceFields(userId);
  return toPreferencesDto(row, assistant);
}

/** Timezone of the user, used to interpret calendar dates (YYYY-MM-DD). */
export async function getUserTimezone(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) throw AppError.notFound("User");
  return user.timezone;
}
