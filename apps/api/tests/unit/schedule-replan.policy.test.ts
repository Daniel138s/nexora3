import { describe, expect, it } from "vitest";
import { evaluateAutomaticReplanPolicy, type AutomaticReplanPolicyInput } from "../../src/modules/schedule/schedule-replan.policy.js";

const safeInput: AutomaticReplanPolicyInput = {
  automationLevel: "auto_reschedule",
  onlyNewTaskPlacements: false,
  onlyAiBlockMoves: true,
  changedBlockCount: 2,
  maxChangedBlocks: 3,
  overflowCount: 0,
  unscheduledTaskCount: 0,
  hourlyLimitReached: false,
  onlyOwnAiBlocksChanged: true,
  allChangesWithinOneDay: true,
  allBlocksMeetDeadlines: true,
  noOtherAssigneeAffected: true,
  allHardConstraintsSatisfied: true,
};

describe("automatic schedule replan policy", () => {
  it("allows only an explicitly opted-in, complete, bounded, safe change set", () => {
    expect(evaluateAutomaticReplanPolicy(safeInput).allowed).toBe(true);
  });

  it.each([
    ["manual", { automationLevel: "manual" }],
    ["suggest", { automationLevel: "suggest" }],
    ["too many changed blocks", { changedBlockCount: 4 }],
    ["overflow", { overflowCount: 1 }],
    ["unscheduled task", { unscheduledTaskCount: 1 }],
    ["hourly cap", { hourlyLimitReached: true }],
    ["pinned, frozen, or user-owned block", { onlyOwnAiBlocksChanged: false }],
    ["team impact", { noOtherAssigneeAffected: false }],
    ["more than one day", { allChangesWithinOneDay: false }],
    ["deadline violation", { allBlocksMeetDeadlines: false }],
    ["unverified hard constraint", { allHardConstraintsSatisfied: false }],
  ] as const)("fails closed for %s", (_name, patch) => {
    expect(evaluateAutomaticReplanPolicy({ ...safeInput, ...patch }).allowed).toBe(false);
  });

  it("auto_schedule permits only new task placements", () => {
    expect(evaluateAutomaticReplanPolicy({
      ...safeInput,
      automationLevel: "auto_schedule",
      onlyNewTaskPlacements: true,
      onlyAiBlockMoves: false,
      changedBlockCount: 1,
    }).allowed).toBe(true);
    expect(evaluateAutomaticReplanPolicy({
      ...safeInput,
      automationLevel: "auto_schedule",
      onlyNewTaskPlacements: false,
      changedBlockCount: 1,
    }).allowed).toBe(false);
  });

  it("auto_reschedule rejects additions and removals, even when AI blocks are eligible", () => {
    expect(evaluateAutomaticReplanPolicy({ ...safeInput, onlyAiBlockMoves: false }).allowed).toBe(false);
  });

  it("does not apply an empty replan", () => {
    expect(evaluateAutomaticReplanPolicy({ ...safeInput, changedBlockCount: 0 })).toMatchObject({ allowed: false });
  });
});
