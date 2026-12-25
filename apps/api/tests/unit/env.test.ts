import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repositoryRoot = resolve(apiRoot, "../..");

const valid = {
  DATABASE_URL: "postgresql://localhost/db",
  JWT_ACCESS_SECRET: "x".repeat(32),
  GAPGPT_API_KEY: "test-gapgpt-key",
};

describe("loadEnv", () => {
  it("keeps the single root .env.example valid and complete for the API runtime", () => {
    const exampleText = readFileSync(resolve(repositoryRoot, ".env.example"), "utf8");
    const example = parseEnv(exampleText);
    const parsed = loadEnv(example);

    expect(parsed.AI_PROVIDER).toBe("gapgpt");
    expect(parsed.DATABASE_URL).toContain("nexora_dev");
    expect(example.TEST_DATABASE_URL).toContain("nexora_test");
    expect(example.GAPGPT_API_KEY).toMatch(/^REPLACE_WITH_/);
    expect(example.AI_MODEL_PRICING_JSON).toBe("{}");
    expect(parsed.AI_AGENT_FAST_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_BALANCED_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_REASONING_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_MODEL_PROFILES_VERIFIED).toBe(false);
    expect(parsed.AI_USER_DAILY_COST_BUDGET_USD).toBe(0);
    expect(parsed.AI_COST_BUDGET_WARNING_PERCENT).toBe(80);
    expect(exampleText).not.toMatch(/(?:ANTHROPIC|GEMINI|GROQ|ORCAROUTER|OLLAMA)_/i);
  });

  it("keeps the local API template focused on GapGPT only", () => {
    const exampleText = readFileSync(resolve(apiRoot, ".env.example"), "utf8");
    const example = parseEnv(exampleText);
    const parsed = loadEnv(example);

    expect(parsed.AI_PROVIDER).toBe("gapgpt");
    expect(parsed.GAPGPT_MODEL).toBe("gpt-5.6-terra");
    expect(parsed.AI_CHAT_FAST_MODEL).toBeUndefined();
    expect(parsed.AI_CHAT_BALANCED_MODEL).toBeUndefined();
    expect(parsed.AI_CHAT_REASONING_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_FAST_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_BALANCED_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_REASONING_MODEL).toBeUndefined();
    expect(parsed.AI_AGENT_MODEL_PROFILES_VERIFIED).toBe(false);
    expect(exampleText).not.toMatch(/(?:ANTHROPIC|GEMINI|GROQ|ORCAROUTER|OLLAMA)_/i);
    expect(exampleText).not.toMatch(/AI_FALLBACK_PROVIDERS|^AI_MODEL=/m);
  });

  it("applies defaults", () => {
    const env = loadEnv(valid);
    expect(env.PORT).toBe(4000);
    expect(env.AI_PROVIDER).toBe("gapgpt");
    expect(env.GAPGPT_MODEL).toBe("gpt-5.6-terra");
    expect(env.AI_MAX_CONCURRENT_REQUESTS).toBe(2);
    expect(env.AI_MAX_INPUT_CHARS).toBe(120_000);
    expect(env.AI_USER_DAILY_COST_BUDGET_USD).toBe(0);
    expect(env.AI_COST_BUDGET_WARNING_PERCENT).toBe(80);
  });

  it("requires a real provider API key by default", () => {
    const { GAPGPT_API_KEY: _key, ...withoutProviderKey } = valid;
    expect(() => loadEnv(withoutProviderKey)).toThrow(/GAPGPT_API_KEY/);
  });

  it("requires DATABASE_URL and a long JWT secret", () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ ...valid, JWT_ACCESS_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("validates PostgreSQL URLs and refuses example secrets in production", () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: "https://example.com/db" })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({
      ...valid,
      NODE_ENV: "production",
      ENFORCE_PLAN_LIMITS: "true",
      JWT_ACCESS_SECRET: "REPLACE_WITH_A_REAL_PRODUCTION_SECRET_VALUE_123456789",
      AUTH_REQUIRE_VERIFIED_EMAIL: "true",
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_test_production_key",
      EMAIL_FROM: "security@nexora.app",
      EMAIL_OUTBOX_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
      PUBLIC_APP_URL: "https://nexora.app",
    })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({
      ...valid,
      NODE_ENV: "production",
      ENFORCE_PLAN_LIMITS: "true",
      JWT_ACCESS_SECRET: "real-secret-value-that-is-long-enough-for-production-123456",
      DATABASE_URL: "postgresql://dbuser:REPLACE_WITH_PASSWORD@db.internal:5432/nexora",
    })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({
      ...valid,
      NODE_ENV: "production",
      ENFORCE_PLAN_LIMITS: "true",
      JWT_ACCESS_SECRET: "real-secret-value-that-is-long-enough-for-production-123456",
      DATABASE_URL: "postgresql://dbuser:secure-password@db.internal:5432/nexora",
      GAPGPT_API_KEY: "REPLACE_WITH_REAL_GAPGPT_API_KEY",
    })).toThrow(/AI_PROVIDER/);
  });

  it("requires commercial plan limits to be enabled in production", () => {
    expect(() => loadEnv({
      ...valid,
      NODE_ENV: "production",
      AUTH_REQUIRE_VERIFIED_EMAIL: "true",
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_test_production_key",
      EMAIL_FROM: "security@nexora.app",
      EMAIL_OUTBOX_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
      JWT_ACCESS_SECRET: "real-secret-value-that-is-long-enough-for-production-123456",
      DATABASE_URL: "postgresql://dbuser:secure-password@db.internal:5432/nexora",
      PUBLIC_APP_URL: "https://nexora.app",
      PUBLIC_API_URL: "https://api.nexora.app",
    })).toThrow(/ENFORCE_PLAN_LIMITS/);
    expect(loadEnv({
      ...valid,
      NODE_ENV: "production",
      ENFORCE_PLAN_LIMITS: "true",
      AUTH_REQUIRE_VERIFIED_EMAIL: "true",
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: "re_test_production_key",
      EMAIL_FROM: "security@nexora.app",
      EMAIL_OUTBOX_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"),
      JWT_ACCESS_SECRET: "real-secret-value-that-is-long-enough-for-production-123456",
      DATABASE_URL: "postgresql://dbuser:secure-password@db.internal:5432/nexora",
      PUBLIC_APP_URL: "https://nexora.app",
      PUBLIC_API_URL: "https://api.nexora.app",
    }).ENFORCE_PLAN_LIMITS).toBe(true);
  });

  it("treats empty values (as in .env.example) as unset", () => {
    // Only the test mock can run without a provider key; GapGPT must still reject it.
    const env = loadEnv({ ...valid, NODE_ENV: "test", AI_PROVIDER: "mock", GAPGPT_API_KEY: "", PORT: "" });
    expect(env.GAPGPT_API_KEY).toBeUndefined();
    expect(env.PORT).toBe(4000);
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "gapgpt", GAPGPT_API_KEY: "" })).toThrow(/GAPGPT_API_KEY/);
  });

  it("accepts optional adaptive chat model overrides and keeps them unset by default", () => {
    const defaults = loadEnv(valid);
    expect(defaults.AI_CHAT_FAST_MODEL).toBeUndefined();
    expect(defaults.AI_CHAT_BALANCED_MODEL).toBeUndefined();
    expect(defaults.AI_CHAT_REASONING_MODEL).toBeUndefined();
    const configured = loadEnv({
      ...valid,
      AI_CHAT_FAST_MODEL: " fast-model-id ",
      AI_CHAT_BALANCED_MODEL: "balanced-model-id",
      AI_CHAT_REASONING_MODEL: "reasoning-model-id",
    });
    expect(configured.AI_CHAT_FAST_MODEL).toBe("fast-model-id");
    expect(configured.AI_CHAT_BALANCED_MODEL).toBe("balanced-model-id");
    expect(configured.AI_CHAT_REASONING_MODEL).toBe("reasoning-model-id");
  });

  it("accepts independent Agent Center model overrides and keeps them unset by default", () => {
    const defaults = loadEnv(valid);
    expect(defaults.AI_AGENT_FAST_MODEL).toBeUndefined();
    expect(defaults.AI_AGENT_BALANCED_MODEL).toBeUndefined();
    expect(defaults.AI_AGENT_REASONING_MODEL).toBeUndefined();
    expect(defaults.AI_AGENT_MODEL_PROFILES_VERIFIED).toBe(false);
    const configured = loadEnv({
      ...valid,
      AI_AGENT_FAST_MODEL: " agent-fast-model ",
      AI_AGENT_BALANCED_MODEL: "agent-balanced-model",
      AI_AGENT_REASONING_MODEL: "agent-reasoning-model",
      AI_AGENT_MODEL_PROFILES_VERIFIED: "true",
    });
    expect(configured.AI_AGENT_FAST_MODEL).toBe("agent-fast-model");
    expect(configured.AI_AGENT_BALANCED_MODEL).toBe("agent-balanced-model");
    expect(configured.AI_AGENT_REASONING_MODEL).toBe("agent-reasoning-model");
    expect(configured.AI_AGENT_MODEL_PROFILES_VERIFIED).toBe(true);
  });

  it("validates the per-provider/model AI pricing catalog", () => {
    const pricing = JSON.stringify({
      "gapgpt:gpt-5.6-terra": { inputUsdPerMillionTokens: 0.2, outputUsdPerMillionTokens: 0.8 },
      "gapgpt:*": { inputUsdPerMillionTokens: 0, outputUsdPerMillionTokens: 0 },
    });
    expect(loadEnv({ ...valid, AI_MODEL_PRICING_JSON: pricing }).AI_MODEL_PRICING_JSON).toBe(pricing);
    expect(() => loadEnv({ ...valid, AI_MODEL_PRICING_JSON: "not-json" })).toThrow(/AI_MODEL_PRICING_JSON/);
    expect(() => loadEnv({ ...valid, AI_MODEL_PRICING_JSON: JSON.stringify({ "groq:*": { inputUsdPerMillionTokens: 0, outputUsdPerMillionTokens: 0 } }) })).toThrow(/AI_MODEL_PRICING_JSON/);
    expect(() => loadEnv({ ...valid, AI_MODEL_PRICING_JSON: JSON.stringify({ "gapgpt:model": { inputUsdPerMillionTokens: -1, outputUsdPerMillionTokens: 0 } }) })).toThrow(/AI_MODEL_PRICING_JSON/);
  });

  it("validates the AI serialized input size limit", () => {
    expect(loadEnv({ ...valid, AI_MAX_INPUT_CHARS: "8000" }).AI_MAX_INPUT_CHARS).toBe(8000);
    expect(() => loadEnv({ ...valid, AI_MAX_INPUT_CHARS: "7999" })).toThrow(/AI_MAX_INPUT_CHARS/);
  });

  it("rejects an invalid PORT", () => {
    expect(() => loadEnv({ ...valid, PORT: "abc" })).toThrow(/PORT/);
  });

  it("accepts only GapGPT in runtime and requires its API key", () => {
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "groq" })).toThrow(/AI_PROVIDER/);
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "gemini" })).toThrow(/AI_PROVIDER/);
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "ollama" })).toThrow(/AI_PROVIDER/);
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "anthropic" })).toThrow(/AI_PROVIDER/);
    expect(() => loadEnv({ ...valid, AI_PROVIDER: "orcarouter" })).toThrow(/AI_PROVIDER/);
    expect(loadEnv({ ...valid, AI_PROVIDER: "gapgpt" }).AI_PROVIDER).toBe("gapgpt");
  });

  it("requires a valid VAPID contact when Web Push keys are enabled", () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const publicKey = ecdh.getPublicKey().toString("base64url");
    const privateKey = ecdh.getPrivateKey().toString("base64url");
    expect(() => loadEnv({ ...valid, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey })).toThrow(/VAPID_SUBJECT/);
    const env = loadEnv({ ...valid, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: "mailto:ops@example.com" });
    expect(env.VAPID_SUBJECT).toBe("mailto:ops@example.com");
    expect(() => loadEnv({ ...valid, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: Buffer.alloc(32, 7).toString("base64url"), VAPID_SUBJECT: "mailto:ops@example.com" })).toThrow(/matching pair/);
  });


  it("allows mock only in tests and rejects it in development and production", () => {
    expect(loadEnv({ ...valid, NODE_ENV: "test", AI_PROVIDER: "mock" }).AI_PROVIDER).toBe("mock");
    expect(() => loadEnv({ ...valid, NODE_ENV: "development", AI_PROVIDER: "mock" })).toThrow(/test-only/);
    expect(() => loadEnv({ ...valid, NODE_ENV: "production", AI_PROVIDER: "mock" })).toThrow(/test-only/);
  });
});
