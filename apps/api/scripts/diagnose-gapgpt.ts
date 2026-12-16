import { z } from "zod";
import { env } from "../src/config/env.js";
import { GapGptProvider } from "../src/modules/ai/providers/gapgpt.provider.js";

async function main() {
  if (!env.GAPGPT_API_KEY) {
    throw new Error("GAPGPT_API_KEY is missing in apps/api/.env");
  }

  const provider = new GapGptProvider({
    apiKey: env.GAPGPT_API_KEY,
    baseUrl: env.GAPGPT_BASE_URL,
    model: env.GAPGPT_MODEL,
    timeoutMs: env.AI_TIMEOUT_MS,
  });

  console.log(`Provider: ${provider.name}`);
  console.log(`Model: ${provider.model}`);
  console.log("Checking forced function calling (structured output)...");

  const structured = await provider.generateStructured({
    name: "gapgpt_health_check",
    description: "Return a health check result.",
    system: "You are testing API compatibility. Return the requested structured result.",
    prompt: "Return ok=true and message='GapGPT structured tool call works'.",
    schema: z.object({ ok: z.boolean(), message: z.string().min(1) }),
    maxOutputTokens: 256,
  });

  const structuredValue = structured.value as { ok?: unknown; message?: unknown };
  if (structuredValue.ok !== true || typeof structuredValue.message !== "string") {
    throw new Error("GapGPT returned an unexpected structured result.");
  }
  console.log("Forced function calling: OK");

  console.log("Checking Agent Center tool calling...");
  const agent = await provider.converse({
    system: "You are testing tool calling. Use the supplied tool for this request; do not answer directly.",
    messages: [{ role: "user", text: "Call the health_check_tool with value 'agent-tool-call-ok'." }],
    tools: [{
      name: "health_check_tool",
      description: "A harmless diagnostic tool. Call it with the requested value.",
      inputSchema: {
        type: "object",
        properties: { value: { type: "string" } },
        required: ["value"],
        additionalProperties: false,
      },
    }],
    maxOutputTokens: 256,
  });

  const calledTool = agent.toolCalls.some((call) => call.name === "health_check_tool");
  if (!calledTool) {
    throw new Error("Chat Completions succeeded, but the model did not issue the diagnostic Agent tool call. Check the selected model's tool-calling support.");
  }

  console.log("Agent tool calling: OK");
  console.log("GapGPT is ready for NEXORA Agent Center.");
  console.log("No user prompt, response content, or API key was printed by this diagnostic.");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown diagnostic failure";
  console.error(`GapGPT diagnostic failed: ${message}`);
  process.exitCode = 1;
});
