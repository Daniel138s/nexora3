import type { ToolDefinition } from "./provider.js";

/**
 * Progressive tool disclosure for chat turns.
 *
 * Every registered tool stays available to the model, but only a compact
 * catalog (name + first sentence) is sent up front. The model itself decides
 * which definitions it needs and asks for them through the `load_tools`
 * meta-tool; the server then serves those full schemas in later rounds.
 * Loading grants no execution rights: allowed sets, Zod validation and the
 * approval workflow are enforced exactly as before.
 *
 * Small allowed sets (e.g. the single-tool compact read path) keep the
 * direct full-schema behavior — there, a load round-trip would cost more
 * than it saves.
 */
export const LOAD_TOOLS_NAME = "load_tools";

const PROGRESSIVE_LOADING_MIN_TOOLS = 9;

export function shouldUseProgressiveLoading(allowedToolCount: number): boolean {
  return allowedToolCount >= PROGRESSIVE_LOADING_MIN_TOOLS;
}

/** The meta-tool that swaps catalog entries for full definitions. */
export function loadToolsDefinition(): ToolDefinition {
  return {
    name: LOAD_TOOLS_NAME,
    description:
      "Load the full definitions (descriptions and parameter schemas) of catalog tools so you can call them. Loading only makes tools available — it executes nothing and needs no approval. Request several names at once when chained tools are needed, and load more later in the same turn when needed. Use all=true only when unsure which tools the request needs.",
    inputSchema: {
      type: "object",
      properties: {
        names: {
          type: "array",
          items: { type: "string" },
          description: "Exact tool names from the catalog to load now",
          maxItems: 55,
        },
        all: {
          type: "boolean",
          description: "Load the entire available catalog",
        },
      },
    },
  };
}

function catalogSummary(description: string): string {
  const sentence = (description.match(/^[^.!?]*[.!?]/)?.[0] ?? description).trim();
  if (sentence.length <= 100) return sentence;
  const cut = sentence.lastIndexOf(" ", 100);
  return `${sentence.slice(0, cut > 0 ? cut : 100).trim()}…`;
}

/**
 * One-line-per-tool catalog rendered as a system segment. Lines carry the
 * first sentence of each tool description (the trigger/action cue) plus an
 * optional mode tag supplied by the caller.
 */
export function buildToolCatalog(
  definitions: readonly ToolDefinition[],
  modes?: ReadonlyMap<string, string>,
): string {
  const lines = definitions.map((definition) => {
    const mode = modes?.get(definition.name);
    const tag = mode ? ` [${mode}]` : "";
    return `- ${definition.name}${tag}: ${catalogSummary(definition.description)}`;
  });
  return [
    "Tool catalog — full definitions are not loaded yet. Before using a tool, call load_tools with the exact catalog names you need (several at once for chained work; you can load more later in the same turn). Loading only makes definitions available — it executes nothing and needs no approval. [read] tools execute immediately; [write] tools only prepare a pending action requiring user approval. If the request needs no tool, answer directly.",
    ...lines,
  ].join("\n");
}

export type ToolLoadResolution = {
  loadedNow: string[];
  alreadyLoaded: string[];
  unavailable: string[];
};

/**
 * Resolve a `load_tools` call against the tools allowed for this turn.
 * Requests outside the allowed set are reported unavailable and never
 * loaded, preserving the existing routing/authorization gates.
 */
export function resolveToolLoadRequest(
  input: unknown,
  allowedDefinitions: readonly ToolDefinition[],
  alreadyLoaded: ReadonlySet<string>,
): ToolLoadResolution {
  const allowedNames = new Set(allowedDefinitions.map((definition) => definition.name));
  const record = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const requested: string[] = [];
  if (record.all === true) {
    requested.push(...allowedDefinitions.map((definition) => definition.name));
  } else if (Array.isArray(record.names)) {
    for (const name of record.names) {
      if (typeof name === "string" && name.trim()) requested.push(name.trim());
    }
  }
  const seen = new Set<string>();
  const loadedNow: string[] = [];
  const already: string[] = [];
  const unavailable: string[] = [];
  for (const name of requested) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (!allowedNames.has(name)) unavailable.push(name);
    else if (alreadyLoaded.has(name)) already.push(name);
    else loadedNow.push(name);
  }
  return { loadedNow, alreadyLoaded: already, unavailable };
}
