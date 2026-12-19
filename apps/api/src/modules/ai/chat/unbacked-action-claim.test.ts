import { describe, expect, it } from "vitest";
import { claimsPendingAction } from "./unbacked-action-claim.js";

describe("pending-action response claims", () => {
  it("detects affirmative claims that require a real pending action", () => {
    expect(claimsPendingAction("The change is ready for your approval in Action review.")).toBe(true);
    expect(claimsPendingAction("این برنامه آمادهٔ تأیید نهایی است.")).toBe(true);
    expect(claimsPendingAction("این تغییر در مرکز بررسی تغییرات منتظر تأیید است.")).toBe(true);
  });

  it("does not flag a clear statement that no action was prepared", () => {
    expect(claimsPendingAction("Nothing is pending and nothing has changed.")).toBe(false);
    expect(claimsPendingAction("هنوز چیزی ثبت نشده و هیچ اقدامی آماده نیست.")).toBe(false);
  });
});
