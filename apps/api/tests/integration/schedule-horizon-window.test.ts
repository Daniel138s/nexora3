import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../../src/infrastructure/prisma.js";
import { addDays, localDate, planningHorizonEnd } from "../../src/common/utils/time.js";
import { planSchedule } from "../../src/modules/schedule/planner.js";
import { API, app, bearer, signUp, useCleanDatabase } from "../helpers.js";

useCleanDatabase();

const localKey = (date: { year: number; month: number; day: number }) =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "07:00", end: "20:00" }));

describe("a requested local-day window is neither widened nor truncated", () => {
  it("returns exactly seven local dates when seven days are requested and the window starts tomorrow", async () => {
    const { token, user } = await signUp();
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(token)).send({
      availability: everyDay,
      maxDailyWorkMinutes: 600,
      bufferMinutes: 0,
    }).expect(200);
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    for (let index = 0; index < 8; index++) {
      await request(app).post(`${API}/tasks`).set(bearer(token)).set("x-workspace-id", workspace.id)
        .send({ title: `Window task ${index}`, estimatedMinutes: 60 }).expect(201);
    }
    const timezone = (await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } })).timezone;

    const response = await request(app).post(`${API}/my-work/plans/propose`).set(bearer(token))
      .send({ horizonDays: 7, startAfterDays: 1 })
      .expect(200);

    const days = (response.body.data.proposal.scenarios as Array<{ proposal: { days: Array<{ date: string }> } }>)
      .flatMap((scenario) => scenario.proposal.days.map((day) => day.date));
    const uniqueDays = [...new Set(days)].sort();
    const today = localDate(new Date(), timezone);
    const tomorrow = localKey(addDays(today, 1));
    const lastRequested = localKey(addDays(today, 7));
    const todayKey = localKey(today);

    expect(uniqueDays).toHaveLength(7);
    expect(uniqueDays[0]).toBe(tomorrow);
    expect(uniqueDays.at(-1)).toBe(lastRequested);
    expect(uniqueDays).not.toContain(todayKey);
  });

  it("includes today when the window is requested from today", async () => {
    const { token, user } = await signUp();
    await request(app).patch(`${API}/users/me/preferences`).set(bearer(token)).send({
      availability: everyDay,
      maxDailyWorkMinutes: 600,
      bufferMinutes: 0,
    }).expect(200);
    const workspace = await prisma.workspace.findFirstOrThrow({ where: { ownerId: user.id, type: "personal" } });
    await request(app).post(`${API}/tasks`).set(bearer(token)).set("x-workspace-id", workspace.id)
      .send({ title: "Today task", estimatedMinutes: 60 }).expect(201);
    const timezone = (await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { timezone: true } })).timezone;

    const response = await request(app).post(`${API}/my-work/plans/propose`).set(bearer(token))
      .send({ horizonDays: 7, startAfterDays: 0 })
      .expect(200);
    const days = (response.body.data.proposal.scenarios as Array<{ proposal: { days: Array<{ date: string }> } }>)
      .flatMap((scenario) => scenario.proposal.days.map((day) => day.date));
    const uniqueDays = [...new Set(days)].sort();
    expect(uniqueDays).toHaveLength(8);
    expect(uniqueDays).toContain(localKey(localDate(new Date(), timezone)));
  });

  it("keeps the maximum horizon bounded by the requested start offset", () => {
    const now = new Date("2026-12-19T08:30:00.000Z");
    const end = planningHorizonEnd(now, "Asia/Tehran", 30);
    const lastDay = addDays(localDate(now, "Asia/Tehran"), 30);
    expect(end.toISOString()).toBe("2027-01-18T20:30:00.000Z");
    expect(localDate(end, "Asia/Tehran")).toMatchObject({ year: lastDay.year, month: lastDay.month, day: lastDay.day + 1 });
  });
});

describe("planner day windows stay local-calendar exact", () => {
  const availability = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: "08:00", end: "10:00" }));

  it("covers seven local dates starting tomorrow in Asia/Tehran", () => {
    const now = new Date("2026-12-19T08:30:00.000Z");
    const result = planSchedule({
      now,
      timezone: "Asia/Tehran",
      availability,
      tasks: [{ id: "t", title: "Task", priority: "high", estimatedMinutes: 60, dueAt: null }],
      busy: [],
      horizonDays: 7,
      earliestStartAt: new Date("2026-12-19T20:30:00.000Z"),
      maxDailyMinutes: 120,
      bufferMinutes: 0,
    });
    const dates = result.days.map((day) => day.date);
    expect(dates).toHaveLength(7);
    expect(dates[0]).toBe("2026-12-20");
    expect(dates.at(-1)).toBe("2026-12-26");
    const planned = localKey(localDate(result.blocks[0]!.startsAt, "Asia/Tehran"));
    expect(planned).toBe("2026-12-20");
    expect(result.blocks[0]!.startsAt.toISOString()).toBe("2026-12-20T04:30:00.000Z");
  });

  it("does not drift across the spring DST change in Europe/Berlin", () => {
    const now = new Date("2027-03-26T09:00:00.000Z");
    const result = planSchedule({
      now,
      timezone: "Europe/Berlin",
      availability,
      tasks: [{ id: "t", title: "Task", priority: "high", estimatedMinutes: 90, dueAt: null }],
      busy: [],
      horizonDays: 3,
      maxDailyMinutes: 120,
      bufferMinutes: 0,
    });
    expect(result.days.map((day) => day.date)).toEqual(["2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29"]);
    expect(result.blocks.every((block) => block.endsAt > block.startsAt)).toBe(true);
  });

  it("does not drift across the autumn DST change in Europe/Berlin", () => {
    const now = new Date("2027-10-29T09:00:00.000Z");
    const result = planSchedule({
      now,
      timezone: "Europe/Berlin",
      availability,
      tasks: [{ id: "t", title: "Task", priority: "high", estimatedMinutes: 90, dueAt: null }],
      busy: [],
      horizonDays: 3,
      maxDailyMinutes: 120,
      bufferMinutes: 0,
    });
    expect(result.days.map((day) => day.date)).toEqual(["2027-10-29", "2027-10-30", "2027-10-31", "2027-11-01"]);
    expect(result.blocks.every((block) => block.endsAt > block.startsAt)).toBe(true);
  });

  it("crosses the year boundary without losing the requested last day", () => {
    const result = planSchedule({
      now: new Date("2026-12-30T09:00:00.000Z"),
      timezone: "UTC",
      availability,
      tasks: [{ id: "t", title: "Task", priority: "high", estimatedMinutes: 60, dueAt: null }],
      busy: [],
      horizonDays: 3,
      maxDailyMinutes: 120,
      bufferMinutes: 0,
    });
    expect(result.days.map((day) => day.date)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});
