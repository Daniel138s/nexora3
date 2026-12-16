import { describe, expect, it } from "vitest";
import { isActive, pageLabel, WORKSPACE_NAV } from "../src/components/layout/nav-items";

const identity = (_fa: string, en: string) => en;

describe("workspace route navigation", () => {
  it("labels every primary workspace route, including nested detail pages", () => {
    for (const item of WORKSPACE_NAV) {
      if (item.href === "/") expect(pageLabel(item.href, identity)).toBe("Overview");
      else expect(pageLabel(item.href, identity), item.href).not.toBe("Overview");
      expect(isActive(item.href, item.href), item.href).toBe(true);
    }
    expect(pageLabel("/projects/project-123", identity)).toBe("Projects");
    expect(pageLabel("/goals/goal-123", identity)).toBe("Goals");
  });

  it("does not mislabel routes that only share a prefix", () => {
    expect(isActive("/tasks-archive", "/tasks")).toBe(false);
    expect(pageLabel("/tasks-archive", identity)).toBe("Overview");
  });

  it("provides labels for utility routes omitted from primary navigation", () => {
    expect(pageLabel("/planner", identity)).toBe("Planner");
    expect(pageLabel("/invite", identity)).toBe("Invite teammates");
    expect(pageLabel("/settings/profile", identity)).toBe("Settings");
  });
});
