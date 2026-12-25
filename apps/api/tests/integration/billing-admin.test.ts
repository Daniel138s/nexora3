import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { API, app, bearer, prisma, refreshCookie, signUp, useCleanDatabase } from "../helpers.js";
import { aiUsageLedger } from "../../src/modules/ai/usage-ledger.js";
import { expireSubscriptions } from "../../src/modules/billing/billing.service.js";

useCleanDatabase();

afterEach(async () => {
  const disposablePlans = await prisma.plan.findMany({ where: { code: { in: ["pro-test", "temporary-pro"] } }, select: { id: true } });
  const ids = disposablePlans.map((plan) => plan.id);
  if (ids.length > 0) {
    await prisma.billingPayment.deleteMany({ where: { planId: { in: ids } } });
    await prisma.subscription.deleteMany({ where: { planId: { in: ids } } });
    await prisma.plan.deleteMany({ where: { id: { in: ids } } });
  }
});

describe("commercial plans, entitlements and administration", () => {
  it("exposes active pricing plans publicly", async () => {
    const response = await request(app).get(`${API}/billing/plans`);
    expect(response.status).toBe(200);
    expect(response.body.data.some((plan: { code: string }) => plan.code === "free")).toBe(true);
  });

  it("provisions the free plan and exposes the current entitlement", async () => {
    const account = await signUp();
    const response = await request(app).get(`${API}/billing/me`).set(bearer(account.token));

    expect(response.status).toBe(200);
    expect(response.body.data.plan).toMatchObject({ code: "free", maxActiveGoals: 3, maxActiveProjects: 2, dailyAiRequests: 10 });
    expect(response.body.data.subscription.plan.code).toBe("free");
  });

  it("reports the configured daily AI cost budget in the billing overview", async () => {
    const account = await signUp();
    const withoutBudget = await request(app).get(`${API}/billing/me`).set(bearer(account.token));
    expect(withoutBudget.status).toBe(200);
    expect(withoutBudget.body.data.plan.dailyAiCostMicrosUsd).toBe(0);
    expect(withoutBudget.body.data.usage.aiCostBudget).toBeNull();

    await prisma.plan.update({ where: { code: "free" }, data: { dailyAiCostMicrosUsd: 1_000_000 } });
    try {
      const withBudget = await request(app).get(`${API}/billing/me`).set(bearer(account.token));
      expect(withBudget.status).toBe(200);
      expect(withBudget.body.data.plan.dailyAiCostMicrosUsd).toBe(1_000_000);
      expect(withBudget.body.data.usage.aiCostBudget).toMatchObject({
        capMicrosUsd: "1000000",
        percentUsed: 0,
        warning: false,
        warningPercent: 80,
        // The vitest suite runs with ENFORCE_PLAN_LIMITS=true.
        enforced: true,
      });
    } finally {
      await prisma.plan.update({ where: { code: "free" }, data: { dailyAiCostMicrosUsd: 0 } });
    }
  });

  it("enforces active goal limits atomically under concurrent requests", async () => {
    const account = await signUp();
    const requests = Array.from({ length: 4 }, (_, index) => request(app)
      .post(`${API}/goals`)
      .set(bearer(account.token))
      .send({ title: `Goal ${index + 1}` }));

    const responses = await Promise.all(requests);
    expect(responses.filter((response) => response.status === 201)).toHaveLength(3);
    const limited = responses.filter((response) => response.status === 403);
    expect(limited).toHaveLength(1);
    expect(limited[0]?.body.error.code).toBe("PLAN_LIMIT_REACHED");
  });

  it("prevents project-limit bypass by archiving and reactivating projects", async () => {
    const account = await signUp();
    const first = await request(app).post(`${API}/projects`).set(bearer(account.token)).send({ name: "Project 1" });
    const second = await request(app).post(`${API}/projects`).set(bearer(account.token)).send({ name: "Project 2" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const archived = await request(app).patch(`${API}/projects/${first.body.data.id}`).set(bearer(account.token)).send({ status: "archived" });
    expect(archived.status).toBe(200);
    const third = await request(app).post(`${API}/projects`).set(bearer(account.token)).send({ name: "Project 3" });
    expect(third.status).toBe(201);

    const reactivated = await request(app).patch(`${API}/projects/${first.body.data.id}`).set(bearer(account.token)).send({ status: "active" });
    expect(reactivated.status).toBe(403);
    expect(reactivated.body.error.code).toBe("PLAN_LIMIT_REACHED");
  });

  it("expires a fixed-term subscription and falls back to the free entitlement", async () => {
    const admin = await signUp();
    const customer = await signUp();
    await prisma.user.update({ where: { id: admin.user.id }, data: { role: "admin" } });
    await request(app).post(`${API}/admin/plans`).set(bearer(admin.token)).send({
      code: "temporary-pro", name: "Temporary Pro", amountMinor: 500, currency: "EUR", billingInterval: "month",
      dailyAiRequests: 30, maxActiveGoals: 15, maxActiveProjects: 10, maxActiveTasks: 500, maxActiveRoutines: 15,
    }).expect(201);
    const grant = await request(app).post(`${API}/admin/subscriptions/grant`).set(bearer(admin.token)).send({
      userId: customer.user.id, planCode: "temporary-pro", durationDays: 5, reason: "Expiration test",
    }).expect(201);
    await prisma.subscription.update({ where: { id: grant.body.data.id }, data: { currentPeriodStart: new Date(Date.now() - 3 * 86_400_000), currentPeriodEnd: new Date(Date.now() - 86_400_000) } });

    expect(await expireSubscriptions()).toBe(1);
    const billing = await request(app).get(`${API}/billing/me`).set(bearer(customer.token));
    expect(billing.status).toBe(200);
    expect(billing.body.data.plan.code).toBe("free");
    expect(billing.body.data.subscription).toBeNull();
  });

  it("uses the assigned plan's AI allowance as the per-day model-call limit", async () => {
    const account = await signUp();
    await prisma.plan.update({ where: { code: "free" }, data: { dailyAiRequests: 1 } });
    try {
      await aiUsageLedger.reserve(account.user.id, randomUUID());
      await expect(aiUsageLedger.reserve(account.user.id, randomUUID())).rejects.toMatchObject({ code: "AI_DAILY_QUOTA_EXCEEDED" });
    } finally {
      await prisma.plan.update({ where: { code: "free" }, data: { dailyAiRequests: 10 } });
    }
  });

  it("protects admin endpoints and permits an administrator to create and grant a plan", async () => {
    const admin = await signUp();
    const customer = await signUp();

    const denied = await request(app).get(`${API}/admin/overview`).set(bearer(customer.token));
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("ADMIN_REQUIRED");

    await prisma.user.update({ where: { id: admin.user.id }, data: { role: "admin" } });

    const planResponse = await request(app)
      .post(`${API}/admin/plans`)
      .set(bearer(admin.token))
      .send({
        code: "pro-test",
        name: "Pro Test",
        amountMinor: 999,
        currency: "EUR",
        billingInterval: "month",
        intervalCount: 1,
        dailyAiRequests: 50,
        maxActiveGoals: 20,
        maxActiveProjects: 10,
        maxActiveTasks: 1000,
        maxActiveRoutines: 20,
        features: { advancedPlanning: true },
      });
    expect(planResponse.status).toBe(201);

    const grant = await request(app)
      .post(`${API}/admin/subscriptions/grant`)
      .set(bearer(admin.token))
      .send({ userId: customer.user.id, planCode: "pro-test", durationDays: 30, reason: "Integration test grant" });
    expect(grant.status).toBe(201);

    const billing = await request(app).get(`${API}/billing/me`).set(bearer(customer.token));
    expect(billing.status).toBe(200);
    expect(billing.body.data.plan.code).toBe("pro-test");
    expect(billing.body.data.plan.maxActiveGoals).toBe(20);

    const overview = await request(app).get(`${API}/admin/overview`).set(bearer(admin.token));
    expect(overview.status).toBe(200);
    expect(overview.body.data.users.total).toBe(2);
  });

  it("blocks suspended users from protected API routes immediately", async () => {
    const admin = await signUp();
    const customer = await signUp();
    await prisma.user.update({ where: { id: admin.user.id }, data: { role: "admin" } });

    const suspended = await request(app)
      .patch(`${API}/admin/users/${customer.user.id}/status`)
      .set(bearer(admin.token))
      .send({ status: "suspended" });
    expect(suspended.status).toBe(200);

    const profile = await request(app).get(`${API}/users/me`).set(bearer(customer.token));
    expect(profile.status).toBe(401);

    const refreshWhileSuspended = await request(app)
      .post(`${API}/auth/refresh`)
      .set("x-nexora-client", "web")
      .set("Cookie", refreshCookie(customer.cookies));
    expect(refreshWhileSuspended.status).toBe(403);
    expect(refreshWhileSuspended.body.error.code).toBe("ACCOUNT_SUSPENDED");

    await request(app)
      .patch(`${API}/admin/users/${customer.user.id}/status`)
      .set(bearer(admin.token))
      .send({ status: "active" })
      .expect(200);
    // Reactivation must not resurrect access JWTs or refresh sessions issued before suspension.
    expect((await request(app).get(`${API}/users/me`).set(bearer(customer.token))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).set("x-nexora-client", "web").set("Cookie", refreshCookie(customer.cookies))).status).toBe(401);
  });

  it("exposes filtered audit history only to administrators", async () => {
    const admin = await signUp();
    const customer = await signUp();
    const visitor = await signUp();
    await prisma.user.update({ where: { id: admin.user.id }, data: { role: "admin" } });

    await request(app)
      .patch(`${API}/admin/users/${customer.user.id}/status`)
      .set(bearer(admin.token))
      .send({ status: "suspended" })
      .expect(200);

    const denied = await request(app).get(`${API}/admin/audit-logs`).set(bearer(visitor.token));
    expect(denied.status).toBe(403);

    const logs = await request(app)
      .get(`${API}/admin/audit-logs?action=admin.user.suspended&page=1&pageSize=10`)
      .set(bearer(admin.token));
    expect(logs.status).toBe(200);
    expect(logs.body.data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "admin.user.suspended", userId: admin.user.id, entityId: customer.user.id }),
    ]));
  });

});
