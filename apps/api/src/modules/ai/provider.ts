import type { ZodType } from "zod";

/**
 * Provider-independent AI contract. Product code depends only on these types,
 * so the model vendor can be replaced without touching business logic.
 */

export type ToolDefinition = {
  name: string;
  description: string;
  /** JSON Schema describing the tool arguments. */
  inputSchema: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  name: string;
  input: unknown;
};

export type ProviderMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text?: string; toolCalls?: ToolCall[] }
  | { role: "tool"; results: { callId: string; name: string; content: string; isError?: boolean }[] };

export type StructuredRequest = {
  /** Machine name of the output (also used as the forced tool name). */
  name: string;
  description: string;
  system: string;
  prompt: string;
  schema: ZodType;
  /** Maximum generated tokens for this operation; adapters clamp to provider limits. */
  maxOutputTokens?: number;
  /** Optional caller cancellation/timeout signal, forwarded to the provider fetch. */
  signal?: AbortSignal;
  /**
   * Structured facts about the request. Real providers ignore this (the data
   * is already in `prompt`); the deterministic mock provider uses it.
   */
  context?: unknown;
};

export type ConverseRequest = {
  system: string;
  messages: ProviderMessage[];
  tools: ToolDefinition[];
  /** Force one registered function for high-confidence, fully specified actions. */
  toolChoice?: { name: string };
  /** Optional per-operation output budget. Providers may use their safe default when unsupported. */
  maxOutputTokens?: number;
  /**
   * Optional: receives text as it is generated. Only honoured when no tools are offered
   * (a plain answer); providers without streaming ignore it and return the whole text.
   */
  onTextDelta?: (delta: string) => void;
  /** Cancels a user-initiated chat request and the active provider fetch. */
  signal?: AbortSignal;
};

export type AiTokenUsage = {
  // Provider APIs often omit individual counters. With exactOptionalPropertyTypes,
  // an explicitly present `undefined` must be represented in the contract.
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  totalTokens?: number | undefined;
};

export type StructuredResult = {
  value: unknown;
  usage?: AiTokenUsage;
};

export type ConverseResult = { text: string; toolCalls: ToolCall[]; usage?: AiTokenUsage };

export interface AiProvider {
  readonly name: string;
  /** Actual model ID used by this adapter, when known. */
  readonly model?: string;
  /** Returns UNTRUSTED data; callers must validate it with their schema. */
  generateStructured(request: StructuredRequest): Promise<StructuredResult>;
  converse(request: ConverseRequest): Promise<ConverseResult>;
}
