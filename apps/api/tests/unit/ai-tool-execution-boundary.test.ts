import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const callerFiles = [
  "../../src/modules/ai/chat/chat.core.ts",
  "../../src/modules/ai/agent-run.service.ts",
  "../../src/modules/ai/chat-prefetch.ts",
];

describe("AI tool execution boundary architecture", () => {
  it("keeps registered handler invocation inside the shared executor", () => {
    const bypasses = callerFiles.flatMap((path) => {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      return [...source.matchAll(/\.execute\s*\(/gu)].map((match) => `${path}:${match.index}`);
    });
    expect(bypasses).toEqual([]);

    const executor = readFileSync(new URL("../../src/modules/ai/tool-executor.ts", import.meta.url), "utf8");
    expect([...executor.matchAll(/\btool\.execute\s*\(/gu)]).toHaveLength(2);
  });
});
