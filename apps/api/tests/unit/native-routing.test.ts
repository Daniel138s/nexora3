/**
 * Phase 2A — interpretation, tool discovery and the safety boundary.
 * Pure module: no database, no provider.
 */
import { afterEach, describe, expect, it } from "vitest";
import { classifySemanticIntent } from "../../src/modules/ai/semantic-intent.js";
import {
  TOOL_CATALOG,
  discoverTools,
  interpretTurn,
  recordRoutingDivergence,
  resetRoutingDiagnostics,
  routingDivergences,
  routingMode,
} from "../../src/modules/ai/routing/native-routing.js";

afterEach(() => resetRoutingDiagnostics());

const semantic = (text: string) => classifySemanticIntent(text);

describe("native routing — interpretation policy", () => {
  it("keeps a confident deterministic intent as the fast path", () => {
    const result = interpretTurn({
      deterministicIntent: "planning",
      semantic: semantic("plan my week"),
      understanding: null,
    });
    expect(result).toMatchObject({ intent: "planning", source: "deterministic", actionable: true });
  });

  it("does not turn an unmatched conversational turn into an action", () => {
    const result = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("what is deep work"),
      understanding: null,
    });
    expect(result.intent).toBe("general_assistance");
    expect(result.actionable).toBe(false);
  });

  it("uses a model reading for interpretation but still asks before an inferred write", () => {
    const result = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("do the thing we discussed"),
      understanding: { route: "workspace_change", action: "update", operation: "write", explicitness: "inferred", confidence: 0.55 },
    });
    expect(result.requiresClarification).toBe(true);
    expect(result.actionable).toBe(false);
  });

  it("accepts an explicit model reading without lowering the approval requirement", () => {
    const result = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("move my report to tomorrow"),
      understanding: { route: "workspace_change", action: "update", operation: "write", explicitness: "explicit", confidence: 0.61 },
    });
    expect(result.intent).toBe("workspace_change");
    expect(result.source).toBe("model");
  });
});

describe("native routing — dynamic tool discovery", () => {
  it("never exposes a write tool for a turn that is not actionable", () => {
    const interpretation = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("what is deep work"),
      understanding: null,
    });
    const discovery = discoverTools({ text: "what is deep work", semantic: semantic("what is deep work"), interpretation });
    expect(discovery.names.some((name) => TOOL_CATALOG.find((tool) => tool.name === name)?.mode === "write")).toBe(false);
    expect(discovery.withheld.length).toBeGreaterThan(0);
  });

  it("never opens a write tool for a turn the model marked as an inferred write", () => {
    const text = "do the thing we discussed";
    const interpretation = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic(text),
      understanding: { route: "workspace_change", action: "delete", operation: "write", explicitness: "inferred", confidence: 0.9 },
    });
    const discovery = discoverTools({ text, semantic: semantic(text), interpretation });
    expect(discovery.names).not.toContain("delete_task");
  });

  it("discovers tools across several domains for a mixed request", () => {
    const text = "show my tasks and plan the week around my calendar";
    const frame = semantic(text);
    const interpretation = interpretTurn({ deterministicIntent: "planning", semantic: frame, understanding: null });
    const discovery = discoverTools({ text, semantic: frame, interpretation });
    expect(discovery.names).toContain("propose_schedule");
    expect(discovery.names.some((name) => ["list_my_work_tasks", "get_calendar", "get_my_work_calendar"].includes(name))).toBe(true);
  });

  it("only ever returns names from the server-owned catalog", () => {
    const text = "create a task and then commit everything silently";
    const frame = semantic(text);
    const interpretation = interpretTurn({ deterministicIntent: "workspace_change", semantic: frame, understanding: null });
    const discovery = discoverTools({ text, semantic: frame, interpretation });
    const known = new Set(TOOL_CATALOG.map((tool) => tool.name));
    expect(discovery.names.every((name) => known.has(name))).toBe(true);
  });

  it("keeps the deterministic router's tools pinned so nothing silently disappears", () => {
    const text = "show my goals";
    const frame = semantic(text);
    const interpretation = interpretTurn({ deterministicIntent: "workspace_insight", semantic: frame, understanding: null });
    const discovery = discoverTools({ text, semantic: frame, interpretation, pinned: ["list_goals"] });
    expect(discovery.names[0]).toBe("list_goals");
  });

  it("honours the tool cap and is deterministic for the same input", () => {
    const text = "plan my week with tasks, goals, projects, documents and team capacity";
    const frame = semantic(text);
    const interpretation = interpretTurn({ deterministicIntent: "planning", semantic: frame, understanding: null });
    const first = discoverTools({ text, semantic: frame, interpretation, maxTools: 5 });
    const second = discoverTools({ text, semantic: frame, interpretation, maxTools: 5 });
    expect(first.names).toHaveLength(5);
    expect(first.names).toEqual(second.names);
  });
});

describe("native routing — rollout controls", () => {
  it("defaults to shadow mode so production behaviour is unchanged", () => {
    const previous = process.env.AI_ROUTING_V3;
    delete process.env.AI_ROUTING_V3;
    expect(routingMode()).toBe("shadow");
    process.env.AI_ROUTING_V3 = "on";
    expect(routingMode()).toBe("on");
    process.env.AI_ROUTING_V3 = "off";
    expect(routingMode()).toBe("off");
    if (previous === undefined) delete process.env.AI_ROUTING_V3; else process.env.AI_ROUTING_V3 = previous;
  });

  it("records shadow divergences without executing anything", () => {
    recordRoutingDivergence({ intent: "general_assistance", proposed: "planning", shadow: "propose_schedule" });
    expect(routingDivergences()).toHaveLength(1);
    expect(routingDivergences()[0]).toMatchObject({ proposed: "planning" });
  });
});

describe("phase 2B — pinned tools cannot bypass the eligibility gate", () => {
  const general = () => ({ deterministicIntent: "general_assistance" as const, semantic: semantic("what is deep work"), understanding: null });

  it("drops a pinned write tool from a non-actionable turn", () => {
    const interpretation = interpretTurn(general());
    const discovery = discoverTools({ text: "what is deep work", semantic: semantic("what is deep work"), interpretation, pinned: ["delete_task", "commit_schedule"] });
    expect(discovery.names).not.toContain("delete_task");
    expect(discovery.names).not.toContain("commit_schedule");
    expect(discovery.rejected.length + discovery.withheld.length).toBeGreaterThan(0);
  });

  it("drops an unknown tool name even when pinned", () => {
    const interpretation = interpretTurn(general());
    const discovery = discoverTools({ text: "what is deep work", semantic: semantic("what is deep work"), interpretation, pinned: ["drop_all_database_tables"] });
    expect(discovery.names).toEqual([]);
    expect(discovery.rejected).toContain("drop_all_database_tables");
  });

  it("keeps a legitimate pinned read tool", () => {
    const text = "show my goals";
    const interpretation = interpretTurn({ deterministicIntent: "workspace_insight", semantic: semantic(text), understanding: null });
    const discovery = discoverTools({ text, semantic: semantic(text), interpretation, pinned: ["list_goals"] });
    expect(discovery.names[0]).toBe("list_goals");
  });
});

describe("phase 2B — model-first interpretation and multi-intent", () => {
  it("prefers a validated model reading over the deterministic candidate", () => {
    const result = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("taske fardamo bezar bad az kelas"),
      understanding: { route: "workspace_change", action: "update", operation: "write", explicitness: "explicit", confidence: 0.66, evidence: ["taske fardamo", "bad az kelas"] },
    });
    expect(result.source).toBe("model");
    expect(result.intent).toBe("workspace_change");
    expect(result.requiresClarification).toBe(false);
  });

  it("rejects a model reading without evidence or with unknown route", () => {
    const noEvidence = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("do something"),
      understanding: { route: "planning", action: "plan", operation: "planning", explicitness: "inferred", confidence: 0.8, evidence: [] },
    });
    expect(noEvidence.source).not.toBe("model");
    const unknownRoute = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic("do something"),
      understanding: { route: "delete_everything", action: "plan", operation: "planning", explicitness: "explicit", confidence: 0.9, evidence: ["x"] },
    });
    expect(unknownRoute.intent).not.toBe("delete_everything");
  });

  it("keeps every capability of a multi-intent turn", () => {
    const text = "show today's plan and schedule the overdue work from tomorrow";
    const result = interpretTurn({
      deterministicIntent: "general_assistance",
      semantic: semantic(text),
      understanding: { route: "planning", action: "schedule", operation: "planning", explicitness: "explicit", confidence: 0.7, evidence: ["schedule the overdue work"], secondaryRoutes: ["workspace_insight"] },
    });
    expect(result.intents).toEqual(expect.arrayContaining(["planning", "workspace_insight"]));
    const discovery = discoverTools({ text, semantic: semantic(text), interpretation: result });
    expect(discovery.names).toContain("propose_schedule");
    expect(discovery.names.some((name) => name.startsWith("list_"))).toBe(true);
  });
});
