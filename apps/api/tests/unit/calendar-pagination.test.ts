import { describe, expect, it } from "vitest";
import { assertCalendarSyncPaginationComplete } from "../../src/modules/calendar/calendar-pagination.js";

describe("calendar provider pagination safety", () => {
  it("accepts a complete final page", () => {
    expect(() => assertCalendarSyncPaginationComplete("google", false)).not.toThrow();
    expect(() => assertCalendarSyncPaginationComplete("microsoft", false)).not.toThrow();
  });

  it.each(["google", "microsoft"] as const)("does not mark a truncated %s sync as successful", (provider) => {
    try {
      assertCalendarSyncPaginationComplete(provider, true);
      throw new Error("Expected the incomplete sync to fail");
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 502, code: "CALENDAR_SYNC_INCOMPLETE" });
      expect((error as Error).message).toContain("more events than could be synchronized");
    }
  });
});
