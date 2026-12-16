import { describe, expect, it } from "vitest";
import { getElapsedSeconds } from "../../src/modules/focus/focus-time.js";

describe("focus timer elapsed-time calculation", () => {
  it("adds the active segment to previously accumulated time", () => {
    const resumedAt = new Date("2026-10-30T10:00:00.000Z");
    expect(getElapsedSeconds({ elapsedSeconds: 120, status: "running", lastResumedAt: resumedAt }, new Date("2026-10-30T10:02:35.900Z"))).toBe(275);
  });

  it("does not add time while a session is paused", () => {
    expect(getElapsedSeconds({ elapsedSeconds: 95, status: "paused", lastResumedAt: null }, new Date())).toBe(95);
  });

  it("never returns a negative elapsed value when the client clock is earlier", () => {
    expect(getElapsedSeconds({ elapsedSeconds: 12, status: "running", lastResumedAt: new Date("2026-10-30T10:00:00.000Z") }, new Date("2026-10-30T09:59:00.000Z"))).toBe(12);
  });
});
