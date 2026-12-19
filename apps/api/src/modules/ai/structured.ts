import type { ZodType, z } from "zod";
import { AppError } from "../../common/errors/app-error.js";
import { logger } from "../../infrastructure/logger.js";
import { aiGateway, type AiFeature } from "./gateway.js";
import type { PlanCheck } from "./plan-validation.js";

const MAX_ATTEMPTS = 2;


/**
 * Schema-only structured generation with one bounded repair attempt.
 * Use this for structured responses that do not need additional business rules.
 */
export async function generateParsedStructured<S extends ZodType>(options: {
  userId: string;
  feature: AiFeature;
  name: string;
  description: string;
  system: string;
  prompt: string;
  schema: S;
  context?: unknown;
  maxOutputTokens?: number;
}): Promise<z.output<S>> {
  let prompt = options.prompt;
  let lastProblems: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const raw = await aiGateway.generateStructured(options.userId, options.feature, {
      name: options.name,
      description: options.description,
      system: options.system,
      prompt,
      schema: options.schema,
      ...(options.context !== undefined ? { context: options.context } : {}),
      ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    });

    const parsed = options.schema.safeParse(raw);
    if (parsed.success) return parsed.data;

    lastProblems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`);
    logger.warn({ feature: options.feature, attempt, problems: lastProblems.length }, "AI structured output rejected");
    prompt = `${options.prompt}\n\nYour previous answer did not match the required schema. Fix these issues and return only the corrected structure:\n- ${lastProblems.slice(0, 10).join("\n- ")}`;
  }

  throw new AppError("The AI could not produce a valid structured response. Please try again.", 502, {
    code: "AI_INVALID_OUTPUT",
    details: lastProblems.slice(0, 5).map((message) => ({ field: "ai", message })),
  });
}

/**
 * Asks the model for structured output and refuses to trust it:
 *   1. the JSON must match the Zod schema,
 *   2. the semantic check (dates, ownership, realism) must report no errors.
 * On failure the problems are fed back once so the model can repair its
 * answer; after that we give up with a 502 instead of returning bad data.
 */
export async function generateValidated<S extends ZodType>(options: {
  userId: string;
  feature?: AiFeature;
  name: string;
  description: string;
  system: string;
  prompt: string;
  schema: S;
  context: unknown;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  check: (value: z.output<S>) => PlanCheck;
}): Promise<{ value: z.output<S>; warnings: string[] }> {
  const feature = options.feature ?? "structured";
  let prompt = options.prompt;
  let lastProblems: string[] = [];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const raw = await aiGateway.generateStructured(options.userId, feature, {
      name: options.name,
      description: options.description,
      system: options.system,
      prompt,
      schema: options.schema,
      context: options.context,
      ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const parsed = options.schema.safeParse(raw);
    if (parsed.success) {
      const check = options.check(parsed.data);
      if (check.errors.length === 0) {
        return { value: parsed.data, warnings: check.warnings };
      }
      lastProblems = check.errors;
    } else {
      lastProblems = parsed.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`);
    }

    logger.warn({ feature, attempt, problems: lastProblems.length }, "AI structured output rejected");
    prompt = `${options.prompt}\n\nYour previous answer was rejected for these reasons. Fix them:\n- ${lastProblems.slice(0, 10).join("\n- ")}`;
  }

  throw new AppError("The AI could not produce a valid result. Please try again.", 502, {
    code: "AI_INVALID_OUTPUT",
    details: lastProblems.slice(0, 5).map((message) => ({ field: "ai", message })),
  });
}
