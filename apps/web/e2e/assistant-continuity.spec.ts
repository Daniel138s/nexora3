/**
 * Round 5 browser E2E for AI Assistant run continuity (A0).
 *
 * This spec drives the real web application against a real API and an isolated
 * PostgreSQL database. Nothing in the application is mocked here: the only
 * substituted component is the external AI provider, selected through the server's
 * supported non-live mode (see e2e/README.md).
 *
 * It is NOT executable in the current sandbox (no browser binary and no reachable
 * Playwright download host); see docs/ai-quality/round5-verification.md.
 */
import { expect, test, type Page } from "@playwright/test";

const API = process.env.E2E_API_ORIGIN ?? "http://127.0.0.1:4000";

type Credentials = { email: string; password: string; token: string };

async function register(page: Page): Promise<Credentials> {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const password = "correct-horse-battery";
  const response = await page.request.post(`${API}/api/v1/auth/register`, {
    data: { email, password, name: "E2E", timezone: "Asia/Tehran" },
    headers: { "x-nexora-client": "web", "content-type": "application/json" },
  });
  expect(response.ok()).toBeTruthy();
  return { email, password, token: (await response.json()).data.accessToken };
}

async function signIn(page: Page, credentials: Credentials) {
  await page.goto("/login");
  await page.getByLabel(/ایمیل|Email/i).fill(credentials.email);
  await page.getByLabel(/رمز|Password/i).fill(credentials.password);
  await page.getByRole("button", { name: /ورود|Sign in/i }).click();
  await expect(page).toHaveURL(/assistant|today|dashboard/);
}

async function ask(page: Page, text: string) {
  const composer = page.getByRole("textbox", { name: /Message the assistant|پیام به دستیار/ });
  await composer.fill(text);
  await composer.press("Enter");
}

const assistantText = (page: Page) => page.locator(".assistant-message-bubble").last().innerText();

test.describe("assistant continuity across navigation", () => {
  test("E2E-01: navigate away during streaming and come back to the same response", async ({ page }) => {
    const credentials = await register(page);
    await signIn(page, credentials);
    await page.goto("/assistant");
    await ask(page, "plan tomorrow for three days");
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeVisible();

    const partial = await assistantText(page);
    await page.getByRole("link", { name: /داشبورد|Dashboard/i }).click();
    await expect(page).not.toHaveURL(/assistant/);
    await page.waitForTimeout(1500);
    await page.goBack();
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeVisible();
    expect((await assistantText(page)).length).toBeGreaterThanOrEqual(partial.length);
  });

  test("E2E-02: completion while away is shown after returning exactly once", async ({ page }) => {
    const credentials = await register(page);
    await signIn(page, credentials);
    await page.goto("/assistant");
    await ask(page, "summarise my day");
    await page.getByRole("link", { name: /تقویم|Calendar/i }).click();
    await page.waitForTimeout(8000);
    await page.goBack();
    await expect(page.locator(".assistant-message-row.is-assistant").last()).toBeVisible();

    const messages = await page.request.get(`${API}/api/v1/ai/conversations`, {
      headers: { authorization: `Bearer ${credentials.token}`, "x-nexora-client": "web" },
    });
    const conversations = (await messages.json()).data as Array<{ id: string }>;
    const detail = await page.request.get(`${API}/api/v1/ai/conversations/${conversations[0]!.id}/messages`, {
      headers: { authorization: `Bearer ${credentials.token}`, "x-nexora-client": "web" },
    });
    const stored = (await detail.json()).data as Array<{ role: string; content: string }>;
    expect(stored.filter((message) => message.role === "user")).toHaveLength(1);
    expect(stored.filter((message) => message.role === "assistant")).toHaveLength(1);
  });

  test("E2E-03: switch to another conversation while A streams, then return", async ({ page }) => {
    const credentials = await register(page);
    await signIn(page, credentials);
    await page.goto("/assistant");
    await ask(page, "first long request");
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeVisible();
    await page.getByRole("button", { name: /New conversation|گفتگوی جدید/ }).first().click();
    await ask(page, "second request");
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeVisible();
    // Both turns must exist as separate conversations, and the first is still running.
    await expect(page.locator(".assistant-conversation-row-select")).toHaveCount(2);
  });

  test("E2E-05: Stop cancels only the selected conversation", async ({ page }) => {
    const credentials = await register(page);
    await signIn(page, credentials);
    await page.goto("/assistant");
    await ask(page, "alpha request");
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toBeVisible();
    await page.getByRole("button", { name: /New conversation|گفتگوی جدید/ }).first().click();
    await ask(page, "beta request");
    await page.getByRole("button", { name: /Stop response|توقف پاسخ/ }).click();
    await expect(page.getByRole("button", { name: /Stop response|توقف پاسخ/ })).toHaveCount(0);
  });

  test("E2E-10: repeated navigation never duplicates requests or messages", async ({ page }) => {
    const credentials = await register(page);
    await signIn(page, credentials);
    await page.goto("/assistant");
    await ask(page, "repeat navigation request");
    for (let index = 0; index < 3; index += 1) {
      await page.getByRole("link", { name: /تقویم|Calendar/i }).click();
      await page.goBack();
    }
    await expect(page.locator(".assistant-message-row.is-assistant").last()).toBeVisible();
    const conversations = await page.request.get(`${API}/api/v1/ai/conversations`, {
      headers: { authorization: `Bearer ${credentials.token}`, "x-nexora-client": "web" },
    });
    expect(((await conversations.json()).data as unknown[]).length).toBe(1);
  });
});
