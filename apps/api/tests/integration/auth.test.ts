import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, PASSWORD, app, bearer, refreshCookie, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const client = { "x-nexora-client": "web" };

describe("registration", () => {
  it("creates a user, returns a token and sets an HttpOnly refresh cookie", async () => {
    const res = await request(app)
      .post(`${API}/auth/register`)
      .send({ email: "  Ada@Example.com ", password: PASSWORD, name: "Ada", timezone: "Asia/Tehran" });

    expect(res.status).toBe(201);
    expect(res.body.data.user).toMatchObject({ email: "ada@example.com", name: "Ada", timezone: "Asia/Tehran" });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.refreshToken).toBeUndefined();

    const cookie = (res.headers["set-cookie"] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it("stores the password hashed, never in plain text", async () => {
    await signUp({ email: "hash@example.com" });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "hash@example.com" } });
    expect(user.passwordHash).not.toContain(PASSWORD);
    expect(user.passwordHash.startsWith("scrypt$")).toBe(true);
  });

  it("rejects duplicate emails, weak passwords and bad input", async () => {
    await signUp({ email: "dup@example.com" });

    const dup = await request(app).post(`${API}/auth/register`).send({ email: "DUP@example.com", password: PASSWORD });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("EMAIL_TAKEN");

    const weak = await request(app).post(`${API}/auth/register`).send({ email: "w@example.com", password: "short" });
    expect(weak.status).toBe(400);
    expect(weak.body.error.details[0].field).toBe("password");

    const tz = await request(app)
      .post(`${API}/auth/register`)
      .send({ email: "t@example.com", password: PASSWORD, timezone: "Mars/Base" });
    expect(tz.status).toBe(400);
  });

  it("creates default preferences", async () => {
    const { token } = await signUp();
    const res = await request(app).get(`${API}/users/me/preferences`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.availability.length).toBe(5);
    expect(res.body.data).toMatchObject({ maxDailyWorkMinutes: 360, bufferMinutes: 10 });
  });
});

describe("login", () => {
  it("logs in with correct credentials", async () => {
    await signUp({ email: "login@example.com" });
    const res = await request(app).post(`${API}/auth/login`).send({ email: "LOGIN@example.com", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    await signUp({ email: "known@example.com" });
    const wrong = await request(app).post(`${API}/auth/login`).send({ email: "known@example.com", password: "wrong-password-1" });
    const unknown = await request(app).post(`${API}/auth/login`).send({ email: "nobody@example.com", password: "wrong-password-1" });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });
});

describe("tokens", () => {
  it("returns the current user with a valid access token", async () => {
    const { token, user } = await signUp();
    const res = await request(app).get(`${API}/users/me`).set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(user.id);
  });

  it("rotates the refresh token and detects reuse of an old one", async () => {
    const { cookies } = await signUp();
    const first = refreshCookie(cookies);

    const rotated = await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", first);
    expect(rotated.status).toBe(200);
    const second = refreshCookie(rotated.headers["set-cookie"] as unknown as string[]);
    expect(second).not.toBe(first);

    // Replaying the old token is treated as theft: the whole family dies.
    const replay = await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", first);
    expect(replay.status).toBe(401);

    const afterReplay = await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", second);
    expect(afterReplay.status).toBe(401);
  });

  it("rotates a refresh token atomically under concurrent requests", async () => {
    const { cookies, user } = await signUp({ email: "concurrent-refresh@example.com" });
    const originalCookie = refreshCookie(cookies);

    const [first, second] = await Promise.all([
      request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", originalCookie),
      request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", originalCookie),
    ]);

    // Exactly one request may claim and rotate a single-use refresh token.
    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);
    expect([first.status, second.status].filter((status) => status === 401)).toHaveLength(1);

    const winner = first.status === 200 ? first : second;
    const winnerCookie = refreshCookie(winner.headers["set-cookie"] as unknown as string[]);
    const rows = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(2);

    const predecessor = rows.find((row) => row.replacedById);
    expect(predecessor?.revokedAt).toBeTruthy();
    expect(rows.some((row) => row.id === predecessor?.replacedById)).toBe(true);

    // The losing concurrent request is treated as replay; the family is revoked.
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", winnerCookie)).status).toBe(401);
  });

  it("stores only a hash of the refresh token", async () => {
    const { cookies } = await signUp();
    const raw = refreshCookie(cookies).split("=")[1]!;
    const rows = await prisma.refreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(raw);
    expect(JSON.stringify(rows)).not.toContain(raw);
  });

  it("requires the client header on cookie endpoints (CSRF defence)", async () => {
    const { cookies } = await signUp();
    const res = await request(app).post(`${API}/auth/refresh`).set("Cookie", refreshCookie(cookies));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("CSRF_REJECTED");
  });

  it("rejects refresh without a cookie", async () => {
    const res = await request(app).post(`${API}/auth/refresh`).set(client);
    expect(res.status).toBe(401);
  });

  it("logout immediately invalidates the device access token", async () => {
    const { cookies, token } = await signUp();
    const cookie = refreshCookie(cookies);

    expect((await request(app).post(`${API}/auth/logout`).set(client).set("Cookie", cookie)).status).toBe(204);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", cookie)).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(token))).status).toBe(401);
  });

  it("logout-all revokes every session", async () => {
    const a = await signUp({ email: "multi@example.com" });
    const login = await request(app).post(`${API}/auth/login`).send({ email: "multi@example.com", password: PASSWORD });
    const other = refreshCookie(login.headers["set-cookie"] as unknown as string[]);

    expect((await request(app).post(`${API}/auth/logout-all`).set(bearer(a.token))).status).toBe(204);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", other)).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", refreshCookie(a.cookies))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(a.token))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(login.body.data.accessToken))).status).toBe(401);
  });
});

describe("account management", () => {
  it("changes the password and logs out other sessions", async () => {
    const { token, cookies } = await signUp({ email: "change@example.com" });
    const otherLogin = await request(app).post(`${API}/auth/login`).send({ email: "change@example.com", password: PASSWORD });
    const otherAccessToken = otherLogin.body.data.accessToken as string;

    const wrong = await request(app)
      .post(`${API}/auth/change-password`)
      .set(bearer(token))
      .send({ currentPassword: "not-my-password", newPassword: "brand-new-password-1" });
    expect(wrong.status).toBe(403);

    const ok = await request(app)
      .post(`${API}/auth/change-password`)
      .set(bearer(token))
      .send({ currentPassword: PASSWORD, newPassword: "brand-new-password-1" });
    expect(ok.status).toBe(200);

    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", refreshCookie(cookies))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(token))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(otherAccessToken))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(ok.body.data.accessToken))).status).toBe(200);
    expect((await request(app).post(`${API}/auth/login`).send({ email: "change@example.com", password: PASSWORD })).status).toBe(401);
    expect((await request(app).post(`${API}/auth/login`).send({ email: "change@example.com", password: "brand-new-password-1" })).status).toBe(200);
  });

  it("updates profile and preferences with validation", async () => {
    const { token } = await signUp();

    const profile = await request(app).patch(`${API}/users/me`).set(bearer(token)).send({ name: "New", timezone: "Europe/Berlin" });
    expect(profile.body.data).toMatchObject({ name: "New", timezone: "Europe/Berlin" });

    expect((await request(app).patch(`${API}/users/me`).set(bearer(token)).send({ email: "x@y.co" })).status).toBe(400);

    const prefs = await request(app)
      .patch(`${API}/users/me/preferences`)
      .set(bearer(token))
      .send({ availability: [{ weekday: 6, start: "18:00", end: "21:00" }], locale: "en" });
    expect(prefs.body.data.availability).toEqual([{ weekday: 6, start: "18:00", end: "21:00" }]);

    const planning = await request(app)
      .patch(`${API}/users/me/preferences`)
      .set(bearer(token))
      .send({ maxDailyWorkMinutes: 420, bufferMinutes: 15 });
    expect(planning.body.data).toMatchObject({ maxDailyWorkMinutes: 420, bufferMinutes: 15 });

    const invalidPlanning = await request(app)
      .patch(`${API}/users/me/preferences`)
      .set(bearer(token))
      .send({ maxDailyWorkMinutes: 30, bufferMinutes: 200 });
    expect(invalidPlanning.status).toBe(400);

    const bad = await request(app)
      .patch(`${API}/users/me/preferences`)
      .set(bearer(token))
      .send({ availability: [{ weekday: 1, start: "20:00", end: "10:00" }] });
    expect(bad.status).toBe(400);
  });

  it("deletes the account and all its data", async () => {
    const { token, user } = await signUp();
    await request(app).post(`${API}/tasks`).set(bearer(token)).send({ title: "Mine" });

    const wrong = await request(app).post(`${API}/auth/delete-account`).set(bearer(token)).send({ password: "wrong-password-1" });
    expect(wrong.status).toBe(403);

    expect((await request(app).post(`${API}/auth/delete-account`).set(bearer(token)).send({ password: PASSWORD })).status).toBe(204);
    expect(await prisma.user.count({ where: { id: user.id } })).toBe(0);
    expect(await prisma.task.count()).toBe(0);
  });
});
