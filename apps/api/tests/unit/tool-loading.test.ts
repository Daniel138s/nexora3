import { describe, expect, it } from "vitest";
import { ALL_TOOL_NAMES, getTool, toolDefinitions } from "../../src/modules/ai/ai.tools.js";
import {
  buildToolCatalog,
  LOAD_TOOLS_NAME,
  loadToolsDefinition,
  resolveToolLoadRequest,
  shouldUseProgressiveLoading,
} from "../../src/modules/ai/tool-loading.js";

describe("progressive tool loading", () => {
  it("only engages for larger catalogs; tiny direct sets stay direct", () => {
    expect(shouldUseProgressiveLoading(0)).toBe(false);
    expect(shouldUseProgressiveLoading(1)).toBe(false);
    expect(shouldUseProgressiveLoading(8)).toBe(false);
    expect(shouldUseProgressiveLoading(9)).toBe(true);
    expect(shouldUseProgressiveLoading(55)).toBe(true);
  });

  it("defines a load_tools meta-tool outside the registry", () => {
    const definition = loadToolsDefinition();
    expect(definition.name).toBe(LOAD_TOOLS_NAME);
    expect(getTool(LOAD_TOOLS_NAME)).toBeUndefined();
    const schema = definition.inputSchema as {
      type?: string;
      properties?: Record<string, { type?: string }>;
    };
    expect(schema.type).toBe("object");
    expect(schema.properties?.names?.type).toBe("array");
    expect(schema.properties?.all?.type).toBe("boolean");
  });

  it("renders a one-line catalog entry for every allowed tool", () => {
    const definitions = toolDefinitions();
    const modes = new Map(definitions.map((definition) => [definition.name, getTool(definition.name)?.mode ?? "read"]));
    const catalog = buildToolCatalog(definitions, modes);
    for (const name of ALL_TOOL_NAMES) {
      expect(catalog, name).toContain(`- ${name} [`);
    }
    expect(catalog).toContain("load_tools");
    for (const line of catalog.split("\n").slice(1)) {
      expect(line.length).toBeLessThanOrEqual(220);
    }
  });

  it("resolves load requests against the allowed set only", () => {
    const allowed = toolDefinitions(["list_tasks", "create_task"]);
    const already = new Set(["list_tasks"]);
    const resolution = resolveToolLoadRequest(
      { names: ["create_task", "create_task", "delete_goal", "list_tasks", 42, ""] },
      allowed,
      already,
    );
    expect(resolution.loadedNow).toEqual(["create_task"]);
    expect(resolution.alreadyLoaded).toEqual(["list_tasks"]);
    expect(resolution.unavailable).toEqual(["delete_goal"]);
  });

  it("loads the whole allowed catalog with all=true and tolerates garbage input", () => {
    const allowed = toolDefinitions(["list_tasks", "create_task"]);
    expect(resolveToolLoadRequest({ all: true }, allowed, new Set()).loadedNow)
      .toEqual(["list_tasks", "create_task"]);
    expect(resolveToolLoadRequest(undefined, allowed, new Set())).toEqual({
      loadedNow: [],
      alreadyLoaded: [],
      unavailable: [],
    });
    expect(resolveToolLoadRequest({ names: "create_task" }, allowed, new Set()).loadedNow).toEqual([]);
  });
});
