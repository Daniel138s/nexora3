/**
 * Model-facing JSON Schema diet, applied only to the wire representation.
 * The server always validates arguments/results with the original Zod
 * schema, so verbosity the model never needs can be dropped without
 * changing execution:
 * - `pattern`: Zod v4 emits full regexes for uuid/email/date-time/etc.
 *   The model copies ids from tool results and writes ISO dates per the
 *   prompt guidance; `format` is kept as the hint.
 * - `additionalProperties`/`title`/`$schema`: annotation noise (no strict
 *   mode is used on provider payloads).
 * - Nullable unions collapse: `anyOf: [T, {type: "null"}]` -> `type: [T, "null"]`.
 * Types, property names, required fields, enums and bounds are preserved.
 */
export function compactWireSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(compactWireSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "pattern" || key === "additionalProperties" || key === "title" || key === "$schema") continue;
    out[key] = compactWireSchema(value);
  }
  for (const key of ["anyOf", "oneOf"] as const) {
    const variants = out[key];
    if (!Array.isArray(variants) || variants.length !== 2) continue;
    const nullAt = variants.findIndex((variant) => {
      if (!variant || typeof variant !== "object") return false;
      const candidate = variant as { type?: unknown; const?: unknown };
      return candidate.type === "null" || candidate.const === null;
    });
    if (nullAt < 0) continue;
    const other = variants[1 - nullAt] as Record<string, unknown> | undefined;
    if (!other || typeof other.type !== "string") continue;
    delete out[key];
    out.type = [other.type, "null"];
    for (const [otherKey, otherValue] of Object.entries(other)) {
      if (otherKey !== "type") out[otherKey] = otherValue;
    }
  }
  return out;
}
