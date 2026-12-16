import request from "supertest";
import { afterAll, beforeEach } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/infrastructure/prisma.js";
export { prisma };

export const app = createApp();

export const PASSWORD = "correct-horse-battery";
export const API = "/api/v1";

export async function resetDb() {
  await prisma.$executeRawUnsafe('TRUNCATE "User", "AuditLog" RESTART IDENTITY CASCADE');
}

/** Standard hooks for integration test files. */
export function useCleanDatabase() {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });
}

let counter = 0;

export async function signUp(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const res = await request(app)
    .post(`${API}/auth/register`)
    .send({ email: `user${counter}@example.com`, password: PASSWORD, timezone: "Asia/Tehran", ...overrides });

  if (res.status !== 201) {
    throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.data.accessToken as string,
    user: res.body.data.user as { id: string; email: string; timezone: string },
    cookies: res.headers["set-cookie"] as unknown as string[],
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Extracts the refresh cookie value from a Set-Cookie header list. */
export function refreshCookie(cookies: string[]): string {
  const found = cookies.find((c) => c.startsWith("nexora_rt="));
  if (!found) throw new Error("No refresh cookie");
  return found.split(";")[0]!;
}

export const futureDate = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
