import request from "supertest";
import { describe, expect, it } from "vitest";
import { hashToken } from "../../src/modules/auth/tokens.js";
import { pruneEmailOutbox } from "../../src/modules/auth/email-outbox.worker.js";
import { prisma } from "../../src/infrastructure/prisma.js";
import { API, PASSWORD, app, bearer, refreshCookie, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const client = { "x-nexora-client": "web" };
const newPassword = "a-new-and-strong-password";

async function createActionToken(userId: string, type: "verify_email" | "reset_password", rawToken: string) {
  return prisma.emailActionToken.create({
    data: {
      userId,
      type,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 15 * 60_000),
    },
  });
}

describe("email verification", () => {
  it("verifies an email once and rejects replay", async () => {
    const { user } = await signUp({ email: "verify@example.com" });
    const rawToken = "verification-token-for-integration-test";
    await createActionToken(user.id, "verify_email", rawToken);

    const verified = await request(app).post(`${API}/auth/email/verify`).send({ token: rawToken });
    expect(verified.status).toBe(200);
    expect(verified.body.data).toEqual({ emailVerified: true });

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(dbUser.emailVerifiedAt).toBeInstanceOf(Date);

    const replay = await request(app).post(`${API}/auth/email/verify`).send({ token: rawToken });
    expect(replay.status).toBe(400);
  });

  it("stores verification tokens as hashes and keeps resend responses non-enumerating", async () => {
    const { user } = await signUp({ email: "resend-known@example.com" });
    const rawToken = "verification-token-hash-test-123456";
    await createActionToken(user.id, "verify_email", rawToken);
    const stored = await prisma.emailActionToken.findUniqueOrThrow({ where: { tokenHash: hashToken(rawToken) } });
    expect(stored.tokenHash).not.toBe(rawToken);
    expect(JSON.stringify(stored)).not.toContain(rawToken);

    const known = await request(app).post(`${API}/auth/email/verification/resend`).send({ email: user.email });
    const unknown = await request(app).post(`${API}/auth/email/verification/resend`).send({ email: "resend-unknown@example.com" });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.data).toEqual(unknown.body.data);
  });

  it("allows only one concurrent use of a verification token", async () => {
    const { user } = await signUp({ email: "verify-race@example.com" });
    const rawToken = "verification-token-concurrent-use-test";
    await createActionToken(user.id, "verify_email", rawToken);

    const results = await Promise.all([
      request(app).post(`${API}/auth/email/verify`).send({ token: rawToken }),
      request(app).post(`${API}/auth/email/verify`).send({ token: rawToken }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
    const stored = await prisma.emailActionToken.findUniqueOrThrow({ where: { tokenHash: hashToken(rawToken) } });
    expect(stored.consumedAt).toBeInstanceOf(Date);
  });

  it("rejects an expired verification token", async () => {
    const { user } = await signUp({ email: "expired-verify@example.com" });
    const rawToken = "expired-verification-token-for-test";
    await prisma.emailActionToken.create({
      data: {
        userId: user.id,
        type: "verify_email",
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    expect((await request(app).post(`${API}/auth/email/verify`).send({ token: rawToken })).status).toBe(400);
  });
});

describe("password recovery", () => {
  it("returns the same response for known and unknown email addresses", async () => {
    const { user } = await signUp({ email: "reset-known@example.com" });
    const known = await request(app).post(`${API}/auth/password/forgot`).send({ email: user.email });
    const unknown = await request(app).post(`${API}/auth/password/forgot`).send({ email: "reset-unknown@example.com" });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body.data).toEqual(unknown.body.data);
  });

  it("allows only one concurrent password reset with the same token", async () => {
    const first = await signUp({ email: "password-reset-race@example.com" });
    const rawToken = "password-reset-concurrent-use-token";
    await createActionToken(first.user.id, "reset_password", rawToken);

    const results = await Promise.all([
      request(app).post(`${API}/auth/password/reset`).send({ token: rawToken, newPassword }),
      request(app).post(`${API}/auth/password/reset`).send({ token: rawToken, newPassword: "another-strong-password" }),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([204, 400]);
    const stored = await prisma.emailActionToken.findUniqueOrThrow({ where: { tokenHash: hashToken(rawToken) } });
    expect(stored.consumedAt).toBeInstanceOf(Date);
  });

  it("resets the password once and revokes every refresh session", async () => {
    const first = await signUp({ email: "password-reset@example.com" });
    const secondLogin = await request(app)
      .post(`${API}/auth/login`)
      .send({ email: "password-reset@example.com", password: PASSWORD });
    const secondAccessToken = secondLogin.body.data.accessToken as string;
    const secondCookie = refreshCookie(secondLogin.headers["set-cookie"] as unknown as string[]);

    const rawToken = "password-reset-token-for-integration-test";
    await createActionToken(first.user.id, "reset_password", rawToken);

    const reset = await request(app)
      .post(`${API}/auth/password/reset`)
      .send({ token: rawToken, newPassword });
    expect(reset.status).toBe(204);

    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", refreshCookie(first.cookies))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", secondCookie)).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(first.token))).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(secondAccessToken))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/password/reset`).send({ token: rawToken, newPassword: "another-new-password" })).status).toBe(400);

    expect((await request(app).post(`${API}/auth/login`).send({ email: first.user.email, password: PASSWORD })).status).toBe(401);
    expect((await request(app).post(`${API}/auth/login`).send({ email: first.user.email, password: newPassword })).status).toBe(200);
  });
});

describe("device sessions", () => {
  it("lists active sessions and allows revoking one device without affecting another", async () => {
    const first = await signUp({ email: "sessions@example.com" });
    const secondLogin = await request(app)
      .post(`${API}/auth/login`)
      .set("user-agent", "NEXORA Test Browser")
      .send({ email: first.user.email, password: PASSWORD });
    const secondCookie = refreshCookie(secondLogin.headers["set-cookie"] as unknown as string[]);
    const secondAccessToken = secondLogin.body.data.accessToken as string;

    const list = await request(app)
      .get(`${API}/auth/sessions`)
      .set(bearer(first.token))
      .set("Cookie", refreshCookie(first.cookies));

    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.filter((session: { isCurrent: boolean }) => session.isCurrent)).toHaveLength(1);
    const secondSession = list.body.data.find((session: { userAgent: string | null }) => session.userAgent === "NEXORA Test Browser");
    expect(secondSession).toBeTruthy();

    const revoked = await request(app)
      .delete(`${API}/auth/sessions/${secondSession.id}`)
      .set(bearer(first.token));
    expect(revoked.status).toBe(204);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", secondCookie)).status).toBe(401);
    expect((await request(app).get(`${API}/users/me`).set(bearer(secondAccessToken))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).set(client).set("Cookie", refreshCookie(first.cookies))).status).toBe(200);
    expect((await request(app).get(`${API}/users/me`).set(bearer(first.token))).status).toBe(200);
  });

  it("does not allow one account to revoke another account session", async () => {
    const first = await signUp({ email: "session-owner@example.com" });
    const other = await signUp({ email: "session-outsider@example.com" });
    const otherRefresh = await prisma.refreshToken.findFirstOrThrow({ where: { userId: other.user.id } });

    const denied = await request(app)
      .delete(`${API}/auth/sessions/${otherRefresh.familyId}`)
      .set(bearer(first.token));
    expect(denied.status).toBe(404);
    const stillActive = await prisma.refreshToken.findFirstOrThrow({ where: { userId: other.user.id, familyId: otherRefresh.familyId } });
    expect(stillActive.revokedAt).toBeNull();
  });
});


describe("transactional email outbox retention", () => {
  it("prunes old terminal messages but preserves pending deliveries", async () => {
    const { user } = await signUp({ email: "outbox-retention@example.com" });
    const old = new Date(Date.now() - 45 * 86_400_000);
    await prisma.emailOutbox.createMany({
      data: [
        { userId: user.id, type: "verify_email", recipient: user.email, status: "sent", sentAt: old, createdAt: old },
        { userId: user.id, type: "reset_password", recipient: user.email, status: "pending", encryptedToken: "encrypted-placeholder", createdAt: old },
      ],
    });

    expect(await pruneEmailOutbox(30)).toBe(1);
    const remaining = await prisma.emailOutbox.findMany({ where: { userId: user.id } });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.status).toBe("pending");
  });
});
