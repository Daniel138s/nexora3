import { createHash, timingSafeEqual } from "node:crypto";

export type GoogleCalendarPushHeaders = {
  channelId?: string;
  resourceId?: string;
  channelToken?: string;
};

export type MicrosoftCalendarNotification = {
  subscriptionId?: unknown;
  clientState?: unknown;
  resource?: unknown;
};

export function hashCalendarPushSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function verifyCalendarPushSecret(expectedHash: string, presentedSecret: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHash) || !presentedSecret) return false;
  const actual = Buffer.from(hashCalendarPushSecret(presentedSecret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function googlePushHeaders(headers: Record<string, string | string[] | undefined>): GoogleCalendarPushHeaders {
  const header = (name: string) => {
    const value = headers[name];
    return typeof value === "string" ? value : undefined;
  };
  const channelId = header("x-goog-channel-id");
  const resourceId = header("x-goog-resource-id");
  const channelToken = header("x-goog-channel-token");
  return {
    ...(channelId !== undefined ? { channelId } : {}),
    ...(resourceId !== undefined ? { resourceId } : {}),
    ...(channelToken !== undefined ? { channelToken } : {}),
  };
}

export function isSafeMicrosoftDeltaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === "graph.microsoft.com"
      && !url.username
      && !url.password
      && /^\/v1\.0\/me\/calendarView\/delta$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function parseMicrosoftNotifications(value: unknown): MicrosoftCalendarNotification[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const notifications = (value as Record<string, unknown>).value;
  if (!Array.isArray(notifications)) return [];
  return notifications.filter((item): item is MicrosoftCalendarNotification => Boolean(item && typeof item === "object" && !Array.isArray(item)));
}
