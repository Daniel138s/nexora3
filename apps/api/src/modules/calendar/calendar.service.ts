import { randomBytes } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { prisma } from "../../infrastructure/prisma.js";
import { getWorkspaceAccess } from "../workspaces/workspace-access.js";
import { toLocalIsoDate, zonedTimeToUtc } from "../../common/utils/time.js";
import { createPkcePair, decryptIntegrationSecret, encryptIntegrationSecret, hashOAuthState } from "./calendar-crypto.js";
import { assertCalendarSyncPaginationComplete } from "./calendar-pagination.js";
import type { CalendarEventInput, CalendarEventPatch, CalendarProviderName } from "./calendar.schema.js";

type ProviderConfig = { clientId: string; clientSecret: string; tokenUrl: string; authorizeUrl: string; scopes: string[] };
type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
type ProviderProfile = { id?: string; sub?: string; email?: string; mail?: string | null; userPrincipalName?: string };
type NormalizedEvent = {
  providerEventId: string;
  calendarId: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: Date;
  endAt: Date;
  isAllDay: boolean;
  status: string;
  htmlLink: string | null;
  etag: string | null;
  providerUpdatedAt: Date | null;
};
type ProviderError = Error & { status?: number; providerCode?: string };

function providerConfig(provider: CalendarProviderName): ProviderConfig {
  if (provider === "google") {
    if (!env.GOOGLE_CALENDAR_CLIENT_ID || !env.GOOGLE_CALENDAR_CLIENT_SECRET) {
      throw new AppError("Google Calendar integration is not configured", 503, { code: "CALENDAR_PROVIDER_NOT_CONFIGURED" });
    }
    return {
      clientId: env.GOOGLE_CALENDAR_CLIENT_ID,
      clientSecret: env.GOOGLE_CALENDAR_CLIENT_SECRET,
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      scopes: ["openid", "email", "profile", "https://www.googleapis.com/auth/calendar"],
    };
  }
  if (!env.MICROSOFT_CALENDAR_CLIENT_ID || !env.MICROSOFT_CALENDAR_CLIENT_SECRET) {
    throw new AppError("Microsoft Calendar integration is not configured", 503, { code: "CALENDAR_PROVIDER_NOT_CONFIGURED" });
  }
  const tenant = encodeURIComponent(env.MICROSOFT_CALENDAR_TENANT_ID);
  return {
    clientId: env.MICROSOFT_CALENDAR_CLIENT_ID,
    clientSecret: env.MICROSOFT_CALENDAR_CLIENT_SECRET,
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scopes: ["openid", "profile", "email", "offline_access", "User.Read", "Calendars.ReadWrite"],
  };
}

function callbackUri(provider: CalendarProviderName): string {
  return new URL(`/api/v1/integrations/calendars/oauth/${provider}/callback`, env.PUBLIC_API_URL).toString();
}

function redirectResult(status: "connected" | "error", provider: CalendarProviderName, reason?: string): string {
  const url = new URL("/settings", env.PUBLIC_APP_URL);
  url.searchParams.set("calendar", status);
  url.searchParams.set("provider", provider);
  if (reason) url.searchParams.set("reason", reason);
  return url.toString();
}

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new AppError("Calendar provider could not be reached", 502, { code: "CALENDAR_PROVIDER_UNAVAILABLE" });
  }
  const text = await response.text();
  let payload: unknown = {};
  try { payload = text ? JSON.parse(text) as unknown : {}; } catch { payload = { message: text.slice(0, 300) }; }
  if (!response.ok) {
    const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const providerError = new Error(typeof record.error_description === "string" ? record.error_description : typeof record.error === "string" ? record.error : `Provider request failed (${response.status})`) as ProviderError;
    providerError.status = response.status;
    if (typeof record.error === "string") providerError.providerCode = record.error;
    throw providerError;
  }
  return payload as T;
}

function asDate(value: string | undefined, allDay = false): Date {
  if (!value) throw new AppError("Calendar provider returned an event without a valid date", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
  const date = allDay && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new AppError("Calendar provider returned an invalid event date", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
  return date;
}

function localAllDayBoundary(value: string, timezone: string): Date {
  const date = value.slice(0, 10);
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return zonedTimeToUtc({ year, month, day, hour: 0, minute: 0 }, timezone);
}

function normalizeGoogleEvent(item: Record<string, unknown>, calendarId: string, timezone: string): NormalizedEvent | null {
  if (typeof item.id !== "string") return null;
  const start = item.start && typeof item.start === "object" ? item.start as Record<string, unknown> : {};
  const end = item.end && typeof item.end === "object" ? item.end as Record<string, unknown> : {};
  const hasStart = typeof start.date === "string" || typeof start.dateTime === "string";
  const hasEnd = typeof end.date === "string" || typeof end.dateTime === "string";
  if (item.status === "cancelled" && (!hasStart || !hasEnd)) return null;
  const isAllDay = typeof start.date === "string";
  const startAt = isAllDay && typeof start.date === "string"
    ? localAllDayBoundary(start.date, timezone)
    : asDate(typeof start.dateTime === "string" ? start.dateTime : undefined);
  const endAt = isAllDay && typeof end.date === "string"
    ? localAllDayBoundary(end.date, timezone)
    : asDate(typeof end.dateTime === "string" ? end.dateTime : undefined);
  return {
    providerEventId: item.id,
    calendarId,
    title: typeof item.summary === "string" && item.summary.trim() ? item.summary.slice(0, 500) : "(No title)",
    description: typeof item.description === "string" ? item.description.slice(0, 20000) : null,
    location: typeof item.location === "string" ? item.location.slice(0, 1000) : null,
    startAt,
    endAt,
    isAllDay,
    status: typeof item.status === "string" ? item.status : "confirmed",
    htmlLink: typeof item.htmlLink === "string" ? item.htmlLink : null,
    etag: typeof item.etag === "string" ? item.etag.slice(0, 255) : null,
    providerUpdatedAt: typeof item.updated === "string" ? asDate(item.updated) : null,
  };
}

function normalizeMicrosoftEvent(item: Record<string, unknown>, calendarId: string, timezone: string): NormalizedEvent | null {
  if (typeof item.id !== "string") return null;
  const start = item.start && typeof item.start === "object" ? item.start as Record<string, unknown> : {};
  const end = item.end && typeof item.end === "object" ? item.end as Record<string, unknown> : {};
  const location = item.location && typeof item.location === "object" ? item.location as Record<string, unknown> : {};
  const isAllDay = item.isAllDay === true;
  if (item.isCancelled === true && (typeof start.dateTime !== "string" || typeof end.dateTime !== "string")) return null;
  const rawStart = typeof start.dateTime === "string" ? asDate(start.dateTime) : null;
  const rawEnd = typeof end.dateTime === "string" ? asDate(end.dateTime) : null;
  const startAt = isAllDay && rawStart ? localAllDayBoundary(toLocalIsoDate(rawStart, timezone), timezone) : rawStart;
  const endAt = isAllDay && rawEnd ? localAllDayBoundary(toLocalIsoDate(rawEnd, timezone), timezone) : rawEnd;
  if (!startAt || !endAt) throw new AppError("Microsoft Graph returned an event without a valid date", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
  return {
    providerEventId: item.id,
    calendarId,
    title: typeof item.subject === "string" && item.subject.trim() ? item.subject.slice(0, 500) : "(No title)",
    description: typeof item.bodyPreview === "string" ? item.bodyPreview.slice(0, 20000) : null,
    location: typeof location.displayName === "string" ? location.displayName.slice(0, 1000) : null,
    startAt,
    endAt,
    isAllDay,
    status: item.isCancelled === true ? "cancelled" : typeof item.showAs === "string" ? item.showAs : "confirmed",
    htmlLink: typeof item.webLink === "string" ? item.webLink : null,
    etag: typeof item['@odata.etag'] === "string" ? String(item['@odata.etag']).slice(0, 255) : null,
    providerUpdatedAt: typeof item.lastModifiedDateTime === "string" ? asDate(item.lastModifiedDateTime) : null,
  };
}

async function exchangeCode(provider: CalendarProviderName, code: string, verifier: string) {
  const config = providerConfig(provider);
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code,
    redirect_uri: callbackUri(provider),
    grant_type: "authorization_code",
    code_verifier: verifier,
  });
  return fetchJson<TokenResponse>(config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

async function fetchProfile(provider: CalendarProviderName, accessToken: string): Promise<{ id: string; email: string }> {
  const profile = provider === "google"
    ? await fetchJson<ProviderProfile>("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${accessToken}` } })
    : await fetchJson<ProviderProfile>("https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName", { headers: { authorization: `Bearer ${accessToken}` } });
  const id = profile.sub ?? profile.id;
  const email = profile.email ?? profile.mail ?? profile.userPrincipalName;
  if (!id || !email) throw new AppError("Calendar provider did not return a usable account identity", 502, { code: "CALENDAR_PROFILE_INVALID" });
  return { id, email };
}

export async function createCalendarAuthorizationUrl(userId: string, workspaceId: string, provider: CalendarProviderName) {
  await getWorkspaceAccess(userId, workspaceId);
  const config = providerConfig(provider);
  const state = randomBytes(32).toString("base64url");
  const { verifier, challenge } = createPkcePair();
  await prisma.calendarOAuthState.create({
    data: {
      stateHash: hashOAuthState(state),
      userId,
      workspaceId,
      provider,
      codeVerifierCiphertext: encryptIntegrationSecret(verifier),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  });
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", callbackUri(provider));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (provider === "google") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
  } else {
    url.searchParams.set("prompt", "select_account");
  }
  return { authorizationUrl: url.toString(), expiresInSeconds: 600 };
}

export async function completeCalendarOAuth(provider: CalendarProviderName, query: { state?: string; code?: string; error?: string }) {
  if (query.error) return redirectResult("error", provider, "provider_denied");
  if (!query.state || !query.code) return redirectResult("error", provider, "invalid_callback");
  const stateHash = hashOAuthState(query.state);
  const state = await prisma.calendarOAuthState.findUnique({ where: { stateHash } });
  if (!state || state.provider !== provider || state.consumedAt || state.expiresAt <= new Date()) {
    return redirectResult("error", provider, "invalid_or_expired_state");
  }
  const consumed = await prisma.calendarOAuthState.updateMany({
    where: { stateHash, provider, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  });
  if (consumed.count !== 1) return redirectResult("error", provider, "state_already_used");

  try {
    await getWorkspaceAccess(state.userId, state.workspaceId);
    const verifier = decryptIntegrationSecret(state.codeVerifierCiphertext);
    const tokens = await exchangeCode(provider, query.code, verifier);
    if (!tokens.access_token) throw new AppError("Calendar provider did not issue an access token", 502, { code: "CALENDAR_TOKEN_EXCHANGE_FAILED" });
    const profile = await fetchProfile(provider, tokens.access_token);
    const [existing, workspace] = await Promise.all([
      prisma.calendarConnection.findFirst({
        where: { userId: state.userId, workspaceId: state.workspaceId, provider },
        select: { id: true, refreshTokenCiphertext: true },
      }),
      prisma.workspace.findUnique({ where: { id: state.workspaceId }, select: { timezone: true } }),
    ]);
    if (!workspace) throw AppError.notFound("Workspace");
    const refreshToken = tokens.refresh_token
      ? encryptIntegrationSecret(tokens.refresh_token)
      : existing?.refreshTokenCiphertext ?? null;
    if (!refreshToken) throw new AppError("Calendar provider did not issue a refresh token. Reconnect and grant offline access.", 502, { code: "CALENDAR_REFRESH_TOKEN_MISSING" });
    const config = providerConfig(provider);
    const scopes = tokens.scope ? tokens.scope.split(" ").filter(Boolean) : config.scopes;
    const data = {
      providerAccountId: profile.id,
      accountEmail: profile.email.toLowerCase(),
      accessTokenCiphertext: encryptIntegrationSecret(tokens.access_token),
      refreshTokenCiphertext: refreshToken,
      tokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
      scopes,
      status: "active" as const,
      nextSyncAt: new Date(),
      syncLockedAt: null,
      lastError: null,
    };
    const connection = existing
      ? await prisma.calendarConnection.update({ where: { id: existing.id }, data })
      : await prisma.calendarConnection.create({ data: { ...data, userId: state.userId, workspaceId: state.workspaceId, provider } });
    logger.info({ provider, connectionId: connection.id, workspaceId: state.workspaceId }, "Calendar account connected");
    return redirectResult("connected", provider);
  } catch (error) {
    logger.warn({ provider, error: error instanceof Error ? error.message : "unknown" }, "Calendar OAuth callback failed");
    return redirectResult("error", provider, "connection_failed");
  }
}

async function getOwnedConnection(userId: string, workspaceId: string, connectionId: string) {
  const connection = await prisma.calendarConnection.findFirst({
    where: { id: connectionId, userId, workspaceId },
    include: { workspace: { select: { timezone: true } } },
  });
  if (!connection) throw AppError.notFound("Calendar connection");
  return connection;
}

export async function assertCalendarConnectionAccess(userId: string, workspaceId: string, connectionId: string): Promise<void> {
  await getOwnedConnection(userId, workspaceId, connectionId);
}

export async function listCalendarConnections(userId: string, workspaceId: string) {
  await getWorkspaceAccess(userId, workspaceId);
  return prisma.calendarConnection.findMany({
    where: { userId, workspaceId, status: { not: "revoked" } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, provider: true, accountEmail: true, calendarId: true, status: true,
      scopes: true, lastSyncedAt: true, nextSyncAt: true, lastError: true, createdAt: true,
    },
  });
}

async function refreshAccessToken(connection: Awaited<ReturnType<typeof getOwnedConnection>>): Promise<string> {
  const now = Date.now();
  if (connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() > now + 120_000) {
    return decryptIntegrationSecret(connection.accessTokenCiphertext);
  }
  if (!connection.refreshTokenCiphertext) {
    await prisma.calendarConnection.update({ where: { id: connection.id }, data: { status: "reauth_required", lastError: "refresh_token_missing" } });
    throw new AppError("Calendar account needs to be reconnected", 401, { code: "CALENDAR_REAUTH_REQUIRED" });
  }
  const config = providerConfig(connection.provider);
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: decryptIntegrationSecret(connection.refreshTokenCiphertext),
    grant_type: "refresh_token",
    scope: config.scopes.join(" "),
  });
  try {
    const tokens = await fetchJson<TokenResponse>(config.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
    if (!tokens.access_token) throw new AppError("Calendar token refresh returned no access token", 502, { code: "CALENDAR_TOKEN_REFRESH_FAILED" });
    await prisma.calendarConnection.update({
      where: { id: connection.id },
      data: {
        accessTokenCiphertext: encryptIntegrationSecret(tokens.access_token),
        ...(tokens.refresh_token ? { refreshTokenCiphertext: encryptIntegrationSecret(tokens.refresh_token) } : {}),
        tokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
        status: "active",
        lastError: null,
      },
    });
    return tokens.access_token;
  } catch (error) {
    const providerError = error as ProviderError;
    if (providerError.providerCode === "invalid_grant" || providerError.status === 401) {
      await prisma.calendarConnection.update({ where: { id: connection.id }, data: { status: "reauth_required", lastError: "refresh_token_rejected" } });
      throw new AppError("Calendar account needs to be reconnected", 401, { code: "CALENDAR_REAUTH_REQUIRED" });
    }
    throw error;
  }
}

async function fetchGoogleEvents(accessToken: string, calendarId: string, timezone: string, from: Date, to: Date) {
  const items: NormalizedEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 8; page += 1) {
    const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
    url.searchParams.set("timeMin", from.toISOString());
    url.searchParams.set("timeMax", to.toISOString());
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("showDeleted", "true");
    url.searchParams.set("maxResults", "250");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const result = await fetchJson<{ items?: Record<string, unknown>[]; nextPageToken?: string }>(url.toString(), { headers: { authorization: `Bearer ${accessToken}` } });
    for (const raw of result.items ?? []) {
      const normalized = normalizeGoogleEvent(raw, calendarId, timezone);
      if (normalized) items.push(normalized);
    }
    pageToken = result.nextPageToken;
    if (!pageToken) break;
  }
  assertCalendarSyncPaginationComplete("google", Boolean(pageToken));
  return items;
}

async function fetchMicrosoftEvents(accessToken: string, calendarId: string, timezone: string, from: Date, to: Date) {
  const items: NormalizedEvent[] = [];
  let nextUrl: string | undefined = "https://graph.microsoft.com/v1.0/me/calendarView?" + new URLSearchParams({
    startDateTime: from.toISOString(),
    endDateTime: to.toISOString(),
    "$top": "250",
    "$select": "id,subject,bodyPreview,start,end,isAllDay,isCancelled,showAs,location,webLink,lastModifiedDateTime,@odata.etag",
  }).toString();
  for (let page = 0; page < 8 && nextUrl; page += 1) {
    const providerPageUrl: URL = new URL(nextUrl);
    if (providerPageUrl.protocol !== "https:" || providerPageUrl.hostname !== "graph.microsoft.com") throw new AppError("Microsoft Graph returned an unexpected pagination URL", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
    const result: { value?: Record<string, unknown>[]; "@odata.nextLink"?: string } = await fetchJson<{ value?: Record<string, unknown>[]; "@odata.nextLink"?: string }>(providerPageUrl.toString(), {
      headers: { authorization: `Bearer ${accessToken}`, Prefer: 'outlook.timezone="UTC"' },
    });
    for (const raw of result.value ?? []) {
      const normalized = normalizeMicrosoftEvent(raw, calendarId, timezone);
      if (normalized) items.push(normalized);
    }
    nextUrl = result["@odata.nextLink"];
  }
  assertCalendarSyncPaginationComplete("microsoft", Boolean(nextUrl));
  return items;
}

async function upsertExternalEvent(connectionId: string, event: NormalizedEvent) {
  return prisma.calendarExternalEvent.upsert({
    where: { connectionId_providerEventId: { connectionId, providerEventId: event.providerEventId } },
    create: { connectionId, ...event },
    update: { ...event, syncedAt: new Date() },
  });
}

export async function syncCalendarConnection(
  userId: string,
  workspaceId: string,
  connectionId: string,
  range: { from?: Date; to?: Date } = {},
) {
  const connection = await getOwnedConnection(userId, workspaceId, connectionId);
  if (connection.status !== "active") throw new AppError("Calendar account needs to be reconnected", 409, { code: "CALENDAR_REAUTH_REQUIRED" });
  const now = new Date();
  const claimed = await prisma.calendarConnection.updateMany({
    where: {
      id: connectionId,
      userId,
      workspaceId,
      status: "active",
      OR: [{ syncLockedAt: null }, { syncLockedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) } }],
    },
    data: { syncLockedAt: now },
  });
  if (claimed.count !== 1) throw AppError.conflict("Calendar sync is already running", "CALENDAR_SYNC_IN_PROGRESS");

  try {
    const freshConnection = await prisma.calendarConnection.findUniqueOrThrow({ where: { id: connectionId }, include: { workspace: { select: { timezone: true } } } });
    const accessToken = await refreshAccessToken(freshConnection);
    const from = range.from ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const to = range.to ?? new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
    if (from >= to || to.getTime() - from.getTime() > 400 * 24 * 60 * 60 * 1000) {
      throw AppError.badRequest("Calendar sync range must be positive and no longer than 400 days");
    }
    const events = connection.provider === "google"
      ? await fetchGoogleEvents(accessToken, connection.calendarId, freshConnection.workspace.timezone, from, to)
      : await fetchMicrosoftEvents(accessToken, connection.calendarId, freshConnection.workspace.timezone, from, to);
    // Upserts are individually idempotent. Do not mark missing events cancelled
    // until every complete provider page has been applied successfully.
    let upserted = 0;
    for (const event of events) {
      await upsertExternalEvent(connectionId, event);
      upserted += 1;
    }
    const syncedAt = new Date();
    const fetchedProviderIds = events.map((event) => event.providerEventId);
    const absentEvents = await prisma.$transaction(async (tx) => {
      const missing = await tx.calendarExternalEvent.updateMany({
        where: {
          connectionId,
          calendarId: connection.calendarId,
          status: { not: "cancelled" },
          startAt: { lt: to },
          endAt: { gt: from },
          ...(fetchedProviderIds.length ? { providerEventId: { notIn: fetchedProviderIds } } : {}),
        },
        data: { status: "cancelled", syncedAt },
      });
      await tx.calendarConnection.update({
        where: { id: connectionId },
        data: { lastSyncedAt: syncedAt, nextSyncAt: new Date(syncedAt.getTime() + 15 * 60 * 1000), syncLockedAt: null, lastError: null },
      });
      return missing;
    });
    return { connectionId, provider: connection.provider, fetched: events.length, upserted, cancelled: absentEvents.count, from, to, syncedAt };
  } catch (error) {
    const providerError = error as ProviderError;
    await prisma.calendarConnection.update({
      where: { id: connectionId },
      data: {
        syncLockedAt: null,
        nextSyncAt: new Date(Date.now() + 5 * 60 * 1000),
        lastError: (providerError.providerCode ?? providerError.message ?? "sync_failed").slice(0, 500),
        ...(providerError.status === 401 ? { status: "reauth_required" as const } : {}),
      },
    }).catch(() => undefined);
    throw error;
  }
}

export async function listExternalCalendarEvents(
  userId: string,
  workspaceId: string,
  connectionId: string,
  query: { from: Date; to: Date; page: number; pageSize: number },
) {
  await getOwnedConnection(userId, workspaceId, connectionId);
  const where = { connectionId, startAt: { lt: query.to }, endAt: { gt: query.from }, status: { not: "cancelled" } };
  const [items, total] = await prisma.$transaction([
    prisma.calendarExternalEvent.findMany({ where, orderBy: [{ startAt: "asc" }, { id: "asc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.calendarExternalEvent.count({ where }),
  ]);
  return { items, meta: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) } };
}

function providerGooglePatchPayload(patch: CalendarEventPatch, existing: { title: string; description: string | null; location: string | null; startAt: Date; endAt: Date; isAllDay: boolean }, timezone: string) {
  const body: Record<string, unknown> = {};
  if (patch.title !== undefined) body.summary = patch.title;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.location !== undefined) body.location = patch.location;
  const changesTime = patch.startAt !== undefined || patch.endAt !== undefined || patch.isAllDay !== undefined;
  if (changesTime) {
    const startAt = patch.startAt ?? existing.startAt;
    const endAt = patch.endAt ?? existing.endAt;
    const isAllDay = patch.isAllDay ?? existing.isAllDay;
    body.start = isAllDay ? { date: toLocalIsoDate(startAt, timezone) } : { dateTime: startAt.toISOString() };
    body.end = isAllDay ? { date: toLocalIsoDate(endAt, timezone) } : { dateTime: endAt.toISOString() };
  }
  return body;
}

function providerCreateBody(provider: CalendarProviderName, input: CalendarEventInput, timezone: string) {
  if (provider === "google") {
    return {
      summary: input.title,
      ...(input.description ? { description: input.description } : {}),
      ...(input.location ? { location: input.location } : {}),
      start: input.isAllDay ? { date: toLocalIsoDate(input.startAt, timezone) } : { dateTime: input.startAt.toISOString() },
      end: input.isAllDay ? { date: toLocalIsoDate(input.endAt, timezone) } : { dateTime: input.endAt.toISOString() },
    };
  }
  return {
    subject: input.title,
    ...(input.description ? { body: { contentType: "text", content: input.description } } : {}),
    ...(input.location ? { location: { displayName: input.location } } : {}),
    isAllDay: input.isAllDay,
    start: { dateTime: (input.isAllDay ? localAllDayBoundary(toLocalIsoDate(input.startAt, timezone), timezone) : input.startAt).toISOString(), timeZone: "UTC" },
    end: { dateTime: (input.isAllDay ? localAllDayBoundary(toLocalIsoDate(input.endAt, timezone), timezone) : input.endAt).toISOString(), timeZone: "UTC" },
  };
}

async function providerEventRequest(connection: Awaited<ReturnType<typeof getOwnedConnection>>, accessToken: string, method: string, eventId?: string, body?: unknown) {
  const base = connection.provider === "google"
    ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(connection.calendarId)}/events`
    : "https://graph.microsoft.com/v1.0/me/events";
  const url = eventId
    ? connection.provider === "google" ? `${base}/${encodeURIComponent(eventId)}` : `${base}/${encodeURIComponent(eventId)}`
    : base;
  const response = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(connection.provider === "microsoft" ? { Prefer: 'outlook.timezone="UTC"' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 204) return null;
  const text = await response.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) as unknown : {}; } catch { data = {}; }
  if (!response.ok) throw new AppError("Calendar provider rejected the event operation", response.status === 401 ? 401 : 502, { code: response.status === 401 ? "CALENDAR_REAUTH_REQUIRED" : "CALENDAR_EVENT_PROVIDER_ERROR" });
  return data as Record<string, unknown>;
}

export async function createExternalCalendarEvent(userId: string, workspaceId: string, connectionId: string, input: CalendarEventInput) {
  const connection = await getOwnedConnection(userId, workspaceId, connectionId);
  if (connection.status !== "active") throw new AppError("Calendar account needs to be reconnected", 409, { code: "CALENDAR_REAUTH_REQUIRED" });
  const accessToken = await refreshAccessToken(connection);
  const response = await providerEventRequest(connection, accessToken, "POST", undefined, providerCreateBody(connection.provider, input, connection.workspace.timezone));
  if (!response) throw new AppError("Calendar provider returned an empty event", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
  const event = connection.provider === "google"
    ? normalizeGoogleEvent(response, connection.calendarId, connection.workspace.timezone)
    : normalizeMicrosoftEvent(response, connection.calendarId, connection.workspace.timezone);
  if (!event) throw new AppError("Calendar provider returned an invalid event", 502, { code: "CALENDAR_INVALID_PROVIDER_DATA" });
  return upsertExternalEvent(connectionId, event);
}

export async function updateExternalCalendarEvent(userId: string, workspaceId: string, connectionId: string, eventId: string, patch: CalendarEventPatch) {
  const connection = await getOwnedConnection(userId, workspaceId, connectionId);
  const existing = await prisma.calendarExternalEvent.findFirst({ where: { id: eventId, connectionId } });
  if (!existing) throw AppError.notFound("Calendar event");
  const accessToken = await refreshAccessToken(connection);
  const googleBody = providerGooglePatchPayload(patch, existing, connection.workspace.timezone);
  const microsoftStart = patch.startAt ?? existing.startAt;
  const microsoftEnd = patch.endAt ?? existing.endAt;
  const response = await providerEventRequest(connection, accessToken, "PATCH", existing.providerEventId, connection.provider === "microsoft" ? {
    ...(patch.title !== undefined ? { subject: patch.title } : {}),
    ...(patch.description !== undefined ? { body: patch.description === null ? { contentType: "text", content: "" } : { contentType: "text", content: patch.description } } : {}),
    ...(patch.location !== undefined ? { location: patch.location === null ? { displayName: "" } : { displayName: patch.location } } : {}),
    ...((patch.startAt !== undefined || patch.isAllDay !== undefined) ? { start: { dateTime: (patch.isAllDay === true ? localAllDayBoundary(toLocalIsoDate(microsoftStart, connection.workspace.timezone), connection.workspace.timezone) : microsoftStart).toISOString(), timeZone: "UTC" } } : {}),
    ...((patch.endAt !== undefined || patch.isAllDay !== undefined) ? { end: { dateTime: (patch.isAllDay === true ? localAllDayBoundary(toLocalIsoDate(microsoftEnd, connection.workspace.timezone), connection.workspace.timezone) : microsoftEnd).toISOString(), timeZone: "UTC" } } : {}),
    ...(patch.isAllDay !== undefined ? { isAllDay: patch.isAllDay } : {}),
  } : googleBody);
  if (!response) return prisma.calendarExternalEvent.update({ where: { id: existing.id }, data: {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.location !== undefined ? { location: patch.location } : {}),
    ...(patch.startAt !== undefined ? { startAt: patch.startAt } : {}),
    ...(patch.endAt !== undefined ? { endAt: patch.endAt } : {}),
    ...(patch.isAllDay !== undefined ? { isAllDay: patch.isAllDay } : {}),
    syncedAt: new Date(),
  } });
  const normalized = connection.provider === "google"
    ? normalizeGoogleEvent(response, connection.calendarId, connection.workspace.timezone)
    : normalizeMicrosoftEvent(response, connection.calendarId, connection.workspace.timezone);
  if (!normalized) throw AppError.badRequest("Calendar provider returned an invalid updated event");
  return upsertExternalEvent(connectionId, normalized);
}

export async function deleteExternalCalendarEvent(userId: string, workspaceId: string, connectionId: string, eventId: string) {
  const connection = await getOwnedConnection(userId, workspaceId, connectionId);
  const existing = await prisma.calendarExternalEvent.findFirst({ where: { id: eventId, connectionId }, select: { id: true, providerEventId: true } });
  if (!existing) throw AppError.notFound("Calendar event");
  const accessToken = await refreshAccessToken(connection);
  await providerEventRequest(connection, accessToken, "DELETE", existing.providerEventId);
  await prisma.calendarExternalEvent.update({ where: { id: existing.id }, data: { status: "cancelled", syncedAt: new Date() } });
  return { id: existing.id, deleted: true };
}

export async function disconnectCalendar(userId: string, workspaceId: string, connectionId: string) {
  const connection = await getOwnedConnection(userId, workspaceId, connectionId);
  await prisma.calendarConnection.delete({ where: { id: connection.id } });
  return { id: connection.id, disconnected: true };
}

export async function syncDueCalendarConnections() {
  const now = new Date();
  const due = await prisma.calendarConnection.findMany({
    where: { status: "active", OR: [{ nextSyncAt: null }, { nextSyncAt: { lte: now } }] },
    orderBy: [{ nextSyncAt: "asc" }, { createdAt: "asc" }],
    take: 10,
    select: { id: true, userId: true, workspaceId: true },
  });
  let synced = 0;
  for (const connection of due) {
    try {
      await syncCalendarConnection(connection.userId, connection.workspaceId, connection.id);
      synced += 1;
    } catch (error) {
      logger.warn({ connectionId: connection.id, error: error instanceof Error ? error.message : "unknown" }, "Scheduled calendar sync failed");
    }
  }
  return { checked: due.length, synced };
}


export async function pruneExpiredCalendarOAuthStates(now = new Date()) {
  const result = await prisma.calendarOAuthState.deleteMany({ where: { expiresAt: { lt: now } } });
  return result.count;
}

export async function pruneOldCalendarEvents(now = new Date()) {
  const cutoff = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  const result = await prisma.calendarExternalEvent.deleteMany({ where: { endAt: { lt: cutoff } } });
  return result.count;
}
