import { getAiProviders } from "../src/modules/ai/providers/index.js";

const probeName = "nexora_tool_call_probe";
const probeTool = {
  name: probeName,
  description: "A diagnostic-only tool. Call it exactly once with { ok: true }.",
  inputSchema: {
    type: "object",
    properties: { ok: { type: "boolean" } },
    required: ["ok"],
    additionalProperties: false,
  },
};

async function main() {
  const providers = getAiProviders();
  let failures = 0;
  console.log(`NEXORA function-calling diagnostic: ${providers.length} configured provider(s)`);

  for (const provider of providers) {
    const startedAt = Date.now();
    try {
      const result = await provider.converse({
        system: "You are running a backend capability check. You must call the supplied diagnostic function exactly once. Do not answer with prose.",
        messages: [{ role: "user", text: `Call ${probeName} with {\"ok\":true}.` }],
        tools: [probeTool],
        toolChoice: { name: probeName },
        maxOutputTokens: 160,
      });
      const call = result.toolCalls.find((item) => item.name === probeName);
      const valid = Boolean(call && call.input && typeof call.input === "object" && (call.input as Record<string, unknown>).ok === true);
      if (!valid) {
        failures += 1;
        console.error(`FAIL ${provider.name}/${provider.model ?? "unknown"}: forced function call was not returned (${Date.now() - startedAt}ms).`);
        continue;
      }
      console.log(`PASS ${provider.name}/${provider.model ?? "unknown"}: function calling works (${Date.now() - startedAt}ms).`);
    } catch (error) {
      failures += 1;
      const message = error instanceof Error ? error.message : "unknown error";
      console.error(`FAIL ${provider.name}/${provider.model ?? "unknown"}: ${message}`);
    }
  }

  if (failures > 0) {
    throw new Error(`Function-calling diagnostic failed for ${failures} provider(s). Configure a tool-capable model/provider or add a working fallback.`);
  }
  console.log("All configured providers passed the function-calling diagnostic.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "AI diagnostic failed");
  throw error;
});
