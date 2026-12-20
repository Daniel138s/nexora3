import { randomUUID } from "node:crypto";
import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";
import { NEXORA_AI_VERSION } from "../../config/version.js";
import { logger } from "../../infrastructure/logger.js";
import { getAiProviders } from "./providers/index.js";
import type { AiChatModelProfile } from "./chat-model-routing.js";
import type { AiProvider, AiTokenUsage, ConverseRequest, ConverseResult, StructuredRequest } from "./provider.js";
import { AiConcurrencyGate } from "./concurrency-gate.js";
import {
  AiProviderCircuitBreaker,
  classifyProviderFailure,
  providerCircuitKey,
} from "./provider-resilience.js";
import {
  aiUsageLedger,
  recordUsageSafely,
  type AiUsageCorrelation,
  type AiUsageFailure,
  type AiUsageLedger,
  type AiUsagePricing,
  type AiUsageReservation,
  type AiUsageResult,
} from "./usage-ledger.js";
import { resolveAiModelPricing } from "./model-pricing.js";

export type AiFeature =
  | "chat"
  | "agent"
  | "goal_clarification"
  | "goal_plan"
  | "goal_replan"
  | "structured";

type ProviderResolver = () => AiProvider;
type ProviderChainResolver = (profile: AiChatModelProfile, purpose: "chat" | "agent") => AiProvider[];
type GatewayOptions = {
  resolveProvider?: ProviderResolver;
  resolveProviders?: ProviderChainResolver;
  concurrencyGate?: AiConcurrencyGate;
  circuitBreaker?: AiProviderCircuitBreaker;
  usageLedger?: Pick<AiUsageLedger, "reserve" | "recordSuccess" | "recordFailure">;
};

type Operation = "conversation" | "structured";
export type AiGatewayUsageContext = Pick<AiUsageCorrelation, "conversationTurnId" | "agentRunId" | "routingProfile">;
type InvocationResult<T> = {
  value: T;
  outputChars: number;
  toolCalls: number;
  usage?: AiTokenUsage;
};

function jsonChars(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

function boundedOutputTokens(value: number | undefined, fallback: number): number {
  const requested = value ?? fallback;
  return Math.max(128, Math.min(Math.floor(requested), 8192));
}

function safeTokenCount(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(10_000_000, Math.floor(value));
}

function tokenAccounting(usage: AiTokenUsage | undefined, inputChars: number, outputChars: number) {
  const providerInputTokens = safeTokenCount(usage?.inputTokens) ?? null;
  const providerOutputTokens = safeTokenCount(usage?.outputTokens) ?? null;
  const estimatedInputTokens = providerInputTokens === null ? Math.ceil(inputChars / 3) : 0;
  const estimatedOutputTokens = providerOutputTokens === null ? Math.ceil(outputChars / 3) : 0;
  const hasProviderInput = providerInputTokens !== null;
  const hasProviderOutput = providerOutputTokens !== null;
  return {
    inputTokens: providerInputTokens ?? estimatedInputTokens,
    outputTokens: providerOutputTokens ?? estimatedOutputTokens,
    providerInputTokens,
    providerOutputTokens,
    estimatedInputTokens,
    estimatedOutputTokens,
    usageSource: hasProviderInput && hasProviderOutput
      ? "provider" as const
      : hasProviderInput || hasProviderOutput
        ? "mixed" as const
        : "estimated" as const,
  };
}

function pricingSnapshot(provider: string, model: string): AiUsagePricing {
  const pricing = resolveAiModelPricing(provider, model);
  return {
    pricingSource: pricing.source,
    inputPricePerMillionUsd: pricing.source === "unpriced" ? null : pricing.inputUsdPerMillionTokens,
    outputPricePerMillionUsd: pricing.source === "unpriced" ? null : pricing.outputUsdPerMillionTokens,
  };
}

function safeProviderError(error: unknown): { errorCode: string; statusCode: number | null } {
  if (error instanceof AppError) {
    return { errorCode: error.code, statusCode: error.statusCode };
  }
  return { errorCode: "AI_UNEXPECTED_ERROR", statusCode: null };
}

/**
 * Sole application-facing entry point for model calls.
 *
 * In addition to process-local concurrency protection, every model invocation
 * reserves a durable daily request unit in PostgreSQL and records token/cost
 * telemetry without persisting prompts, completions, or tool arguments.
 */
export class AiGateway {
  private readonly resolveProviders: ProviderChainResolver;
  private readonly concurrencyGate: AiConcurrencyGate;
  private readonly circuitBreaker: AiProviderCircuitBreaker;
  private readonly usageLedger: Pick<AiUsageLedger, "reserve" | "recordSuccess" | "recordFailure">;

  constructor(options: GatewayOptions = {}) {
    this.resolveProviders = options.resolveProviders ?? (options.resolveProvider ? () => [options.resolveProvider!()] : getAiProviders);
    this.concurrencyGate = options.concurrencyGate ?? new AiConcurrencyGate(env.AI_MAX_CONCURRENT_REQUESTS, env.AI_MAX_QUEUED_REQUESTS);
    this.circuitBreaker = options.circuitBreaker ?? new AiProviderCircuitBreaker({
      enabled: env.AI_PROVIDER_CIRCUIT_BREAKER_ENABLED,
      failureThreshold: env.AI_PROVIDER_CIRCUIT_BREAKER_FAILURE_THRESHOLD,
      openDurationMs: env.AI_PROVIDER_CIRCUIT_BREAKER_OPEN_MS,
    });
    this.usageLedger = options.usageLedger ?? aiUsageLedger;
  }

  converse(userId: string, feature: AiFeature, request: ConverseRequest, usageContext: AiGatewayUsageContext = {}): Promise<ConverseResult> {
    const featureBudget = feature === "agent"
      ? env.AI_AGENT_MAX_OUTPUT_TOKENS
      : env.AI_CHAT_MAX_OUTPUT_TOKENS;
    const normalized: ConverseRequest = {
      ...request,
      maxOutputTokens: boundedOutputTokens(Math.min(request.maxOutputTokens ?? featureBudget, featureBudget), featureBudget),
    };

    const inputChars = jsonChars({
      system: normalized.system,
      messages: normalized.messages,
      tools: normalized.tools,
      ...(normalized.toolChoice ? { toolChoice: normalized.toolChoice } : {}),
    });

    return this.execute(userId, feature, "conversation", inputChars, normalized.maxOutputTokens ?? featureBudget, async (provider) => {
      const result = await provider.converse(normalized);
      if (normalized.toolChoice && result.toolCalls.length === 0) {
        logger.warn({
          event: "ai.provider.required_tool_missing",
          provider: provider.name,
          model: provider.model ?? "unknown",
          expectedTool: normalized.toolChoice.name,
          returnedTools: result.toolCalls.map((call) => call.name),
        }, "AI provider did not honor the required tool call");
        throw new AppError("The AI provider did not return the required workspace action. No action was executed.", 502, {
          code: "AI_REQUIRED_TOOL_NOT_CALLED",
        });
      }
      return {
        value: result,
        outputChars: result.text.length + jsonChars(result.toolCalls),
        toolCalls: result.toolCalls.length,
        ...(result.usage ? { usage: result.usage } : {}),
      };
    }, normalized.signal, usageContext, usageContext.routingProfile ?? "balanced");
  }

  /** Safe runtime metadata for startup diagnostics. Never includes credentials. */
  runtimeInfo(): { provider: string; model: string; fallbacks: string[]; applicationVersion: string } {
    const providers = this.resolveProviders("balanced", "chat");
    const primary = providers[0];
    return {
      provider: primary?.name ?? env.AI_PROVIDER,
      model: primary?.model ?? env.GAPGPT_MODEL,
      fallbacks: providers.slice(1).map((provider) => provider.name),
      applicationVersion: NEXORA_AI_VERSION,
    };
  }

  generateStructured(userId: string, feature: AiFeature, request: StructuredRequest, usageContext: AiGatewayUsageContext = {}): Promise<unknown> {
    const normalized: StructuredRequest = {
      ...request,
      maxOutputTokens: boundedOutputTokens(
        Math.min(request.maxOutputTokens ?? env.AI_STRUCTURED_MAX_OUTPUT_TOKENS, env.AI_STRUCTURED_MAX_OUTPUT_TOKENS),
        env.AI_STRUCTURED_MAX_OUTPUT_TOKENS,
      ),
    };
    const inputChars = normalized.system.length + normalized.prompt.length + normalized.description.length;

    return this.execute(userId, feature, "structured", inputChars, normalized.maxOutputTokens ?? env.AI_STRUCTURED_MAX_OUTPUT_TOKENS, async (provider) => {
      const result = await provider.generateStructured(normalized);
      return {
        value: result.value,
        outputChars: jsonChars(result.value),
        toolCalls: 0,
        ...(result.usage ? { usage: result.usage } : {}),
      };
    }, normalized.signal, usageContext, "balanced");
  }

  private async execute<T>(
    userId: string,
    feature: AiFeature,
    operation: Operation,
    inputChars: number,
    reservedOutputTokens: number,
    invoke: (provider: AiProvider) => Promise<InvocationResult<T>>,
    signal?: AbortSignal,
    usageContext: AiGatewayUsageContext = {},
    routingProfile: AiChatModelProfile = "balanced",
  ): Promise<T> {
    const aiRequestId = randomUUID();
    const startedAt = Date.now();
    let queueWaitMs = 0;
    const queueStartedAt = Date.now();
    let release: (() => void) | undefined;
    let provider: AiProvider | undefined;
    let attemptedProviders = 0;

    try {
      if (signal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
      if (inputChars > env.AI_MAX_INPUT_CHARS) {
        throw new AppError(
          "This AI request contains too much context. Shorten the request and try again.",
          413,
          { code: "AI_CONTEXT_TOO_LARGE" },
        );
      }
      release = await this.concurrencyGate.acquire(Math.max(env.AI_CONCURRENCY_WAIT_MS, 90_000), signal);
      queueWaitMs = Date.now() - queueStartedAt;
      if (signal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
      const providerPurpose = feature === "agent" ? "agent" : "chat";
      const providers = this.resolveProviders(routingProfile, providerPurpose);
      if (providers.length === 0) throw new AppError("No AI provider is configured", 503, { code: "AI_PROVIDER_UNAVAILABLE" });

      let result: InvocationResult<T> | undefined;
      let lastProviderError: unknown;
      for (let index = 0; index < providers.length; index += 1) {
        if (signal?.aborted) throw new AppError("The AI request was cancelled.", 499, { code: "AI_CANCELLED" });
        const candidate = providers[index]!;
        const circuitKey = providerCircuitKey(candidate);
        const lease = this.circuitBreaker.acquire(circuitKey);
        if (!lease) {
          logger.warn({
            event: "ai.provider.circuit_open",
            aiRequestId,
            provider: candidate.name,
            model: candidate.model ?? "unknown",
            circuit: this.circuitBreaker.snapshot(circuitKey),
          }, "Skipping AI provider while its circuit is open");
          continue;
        }

        const attemptNumber = attemptedProviders + 1;
        let reservation: AiUsageReservation;
        try {
          // Quota is reserved per real provider invocation. Every fallback
          // attempt is independently accounted and receives its own event id.
          reservation = await this.usageLedger.reserve(userId, randomUUID(), {
            gatewayRequestId: aiRequestId,
            ...(usageContext.conversationTurnId ? { conversationTurnId: usageContext.conversationTurnId } : {}),
            ...(usageContext.agentRunId ? { agentRunId: usageContext.agentRunId } : {}),
            routingProfile,
            attemptNumber,
          });
        } catch (error) {
          this.circuitBreaker.release(lease);
          if (error instanceof AppError) throw error;
          throw new AppError("AI usage controls are temporarily unavailable. Please try again shortly.", 503, {
            code: "AI_USAGE_LEDGER_UNAVAILABLE",
          });
        }

        provider = candidate;
        attemptedProviders += 1;
        const attemptStartedAt = Date.now();
        try {
          result = await invoke(candidate);
          this.circuitBreaker.recordSuccess(lease);
          const durationMs = Date.now() - attemptStartedAt;
          const accounting = tokenAccounting(result.usage, inputChars, result.outputChars);
          const model = candidate.model ?? "unknown";
          const pricing = pricingSnapshot(candidate.name, model);
          const usageRecord: AiUsageResult = {
            feature,
            operation,
            provider: candidate.name,
            model,
            inputChars,
            outputChars: result.outputChars,
            ...accounting,
            reservedOutputBudgetTokens: reservedOutputTokens,
            ...pricing,
            durationMs,
            // Queue wait belongs to the Gateway request, not each fallback attempt.
            queueWaitMs: attemptNumber === 1 ? queueWaitMs : 0,
          };
          await recordUsageSafely(() => this.usageLedger.recordSuccess(reservation, usageRecord), reservation.requestId);

          if (index > 0) {
            logger.warn({
              event: "ai.provider.failover_succeeded",
              aiRequestId,
              feature,
              fromProvider: providers[0]?.name,
              toProvider: candidate.name,
              model,
              skippedProviders: providers.slice(1, index).map((item) => item.name),
            }, "AI request completed through fallback provider");
          }
          break;
        } catch (candidateError) {
          lastProviderError = candidateError;
          const failure = safeProviderError(candidateError);
          const model = candidate.model ?? "unknown";
          const pricing = pricingSnapshot(candidate.name, model);
          const failureRecord: AiUsageFailure = {
            feature,
            operation,
            provider: candidate.name,
            model,
            inputChars,
            outputChars: 0,
            estimatedInputTokens: Math.ceil(inputChars / 3),
            estimatedOutputTokens: 0,
            reservedOutputBudgetTokens: reservedOutputTokens,
            durationMs: Date.now() - attemptStartedAt,
            queueWaitMs: attemptNumber === 1 ? queueWaitMs : 0,
            ...pricing,
            errorCode: failure.errorCode,
            errorStatusCode: failure.statusCode,
          };
          await recordUsageSafely(() => this.usageLedger.recordFailure(reservation, failureRecord), reservation.requestId);

          const disposition = classifyProviderFailure(candidateError);
          if (disposition.circuitFailure) {
            const opened = this.circuitBreaker.recordFailure(lease);
            if (opened) {
              logger.warn({
                event: "ai.provider.circuit_opened",
                aiRequestId,
                provider: candidate.name,
                model,
                circuit: this.circuitBreaker.snapshot(circuitKey),
              }, "AI provider circuit opened after consecutive availability failures");
            }
          } else {
            this.circuitBreaker.release(lease);
          }
          const hasNext = index < providers.length - 1;
          if (!disposition.failover || !hasNext) throw candidateError;
          logger.warn({
            event: "ai.provider.failover_attempt",
            aiRequestId,
            feature,
            provider: candidate.name,
            model,
            errorCode: failure.errorCode,
            statusCode: failure.statusCode,
            nextProvider: providers[index + 1]?.name,
          }, "AI provider failed; trying configured fallback");
        }
      }

      if (!result || !provider) {
        if (attemptedProviders === 0) {
          throw new AppError("All configured AI providers are temporarily unavailable. Please try again shortly.", 503, {
            code: "AI_PROVIDER_CIRCUIT_OPEN",
          });
        }
        throw lastProviderError ?? new AppError("No AI provider returned a result", 503, { code: "AI_PROVIDER_UNAVAILABLE" });
      }

      const durationMs = Date.now() - startedAt;
      const accounting = tokenAccounting(result.usage, inputChars, result.outputChars);
      logger.info({
        event: "ai.request.completed",
        aiRequestId,
        conversationTurnId: usageContext.conversationTurnId,
        agentRunId: usageContext.agentRunId,
        feature,
        operation,
        routingProfile,
        provider: provider.name,
        model: provider.model ?? "unknown",
        durationMs,
        queueWaitMs,
        inputChars,
        outputChars: result.outputChars,
        inputTokens: accounting.inputTokens,
        outputTokens: accounting.outputTokens,
        usageSource: accounting.usageSource,
        toolCalls: result.toolCalls,
        providerAttempts: attemptedProviders,
        success: true,
      }, "AI request completed");
      return result.value;
    } catch (error) {
      if (!release) queueWaitMs = Date.now() - queueStartedAt;
      const knownError = error instanceof AppError ? error : undefined;
      const safeError = knownError ?? new AppError(
        "The AI service encountered an unexpected error. Please try again.",
        502,
        { code: "AI_UNEXPECTED_ERROR" },
      );
      logger.warn({
        event: "ai.request.failed",
        aiRequestId,
        conversationTurnId: usageContext.conversationTurnId,
        agentRunId: usageContext.agentRunId,
        feature,
        operation,
        routingProfile,
        provider: provider?.name ?? env.AI_PROVIDER,
        model: provider?.model ?? "unknown",
        durationMs: Date.now() - startedAt,
        queueWaitMs,
        inputChars,
        providerAttempts: attemptedProviders,
        errorCode: safeError.code,
        statusCode: safeError.statusCode,
        errorType: error instanceof Error ? error.name : typeof error,
      }, "AI request failed");
      throw safeError;
    } finally {
      release?.();
    }
  }
}

export const aiGateway = new AiGateway();
