import { describe, expect, it } from "vitest";
import {
  DIALOGUE_LEASE_HEARTBEAT_MS,
  DIALOGUE_LEASE_STALE_MS,
  DIALOGUE_LEASE_TTL_MS,
  isDialogueLeaseStale,
} from "../../src/modules/ai/dialogue-state.repository.js";

describe("dialogue lease staleness (v18.73)", () => {
  const now = new Date("2026-11-07T12:00:00.000Z");

  it("treats a lease untouched beyond the stale window as orphaned", () => {
    expect(isDialogueLeaseStale(new Date(now.getTime() - DIALOGUE_LEASE_STALE_MS - 1), now)).toBe(true);
    expect(isDialogueLeaseStale(new Date(now.getTime() - DIALOGUE_LEASE_STALE_MS + 1), now)).toBe(false);
    expect(isDialogueLeaseStale(now, now)).toBe(false);
  });

  it("keeps heartbeat cadence well inside the stale window and TTL", () => {
    expect(DIALOGUE_LEASE_HEARTBEAT_MS).toBeLessThan(DIALOGUE_LEASE_STALE_MS);
    expect(DIALOGUE_LEASE_STALE_MS).toBeLessThan(DIALOGUE_LEASE_TTL_MS);
    // At least four heartbeats fit inside the stale window, so a live owner
    // refreshes updatedAt long before any reclaimer can act.
    expect(DIALOGUE_LEASE_STALE_MS).toBeGreaterThanOrEqual(DIALOGUE_LEASE_HEARTBEAT_MS * 4);
  });
});
