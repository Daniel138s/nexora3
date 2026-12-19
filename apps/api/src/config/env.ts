import { createECDH, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const aiModelPriceSchema = z.object({
  inputUsdPerMillionTokens: z.number().min(0).max(100000),
  outputUsdPerMillionTokens: z.number().min(0).max(100000),
}).strict();
const aiModelPricingCatalogSchema = z.record(z.string().min(1), aiModelPriceSchema);

const boolFromString = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),

    /** Comma-separated list of allowed browser origins. */
    CORS_ORIGIN: z.string().min(1).default("http://localhost:3000"),
    TRUST_PROXY: boolFromString.default(false),

    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

    JWT_ACCESS_SECRET: z
      .string()
      .min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
    ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    AUTH_REQUIRE_VERIFIED_EMAIL: boolFromString.default(false),
    EMAIL_PROVIDER: z.enum(["disabled", "resend"]).default("disabled"),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** 32-byte base64url key used to encrypt action tokens in the durable email outbox. */
    EMAIL_OUTBOX_ENCRYPTION_KEY: z.string().optional(),
    EMAIL_FROM: z.string().trim().min(3).max(255).optional(),
    PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
    PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),
    GOOGLE_CALENDAR_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CALENDAR_CLIENT_SECRET: z.string().min(1).optional(),
    MICROSOFT_CALENDAR_CLIENT_ID: z.string().min(1).optional(),
    MICROSOFT_CALENDAR_CLIENT_SECRET: z.string().min(1).optional(),
    MICROSOFT_CALENDAR_TENANT_ID: z.string().min(1).default("common"),
    CALENDAR_WEBHOOK_PUBLIC_URL: z.string().url().optional(),
    CALENDAR_PUSH_ENABLED: boolFromString.default(false),
    SCHEDULE_REPLAN_DEBOUNCE_MS: z.coerce.number().int().min(1000).max(300000).default(45000),
    SCHEDULE_FROZEN_WINDOW_MINUTES: z.coerce.number().int().min(0).max(360).default(60),
    SCHEDULE_AUTO_MAX_CHANGED_BLOCKS: z.coerce.number().int().min(0).max(50).default(3),
    SCHEDULE_AUTO_REPLAN_MAX_PER_HOUR: z.coerce.number().int().min(0).max(100).default(3),
    /** Dedicated 32-byte key for OAuth access/refresh tokens. Never reuse the JWT secret. */
    INTEGRATION_TOKEN_ENCRYPTION_KEY: z.string().optional(),
    EMAIL_VERIFICATION_TTL_MINUTES: z.coerce.number().int().min(10).max(1440).default(60),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),

    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
    API_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).max(100000).default(900),
    API_WRITE_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).max(50000).default(180),
    ADMIN_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().min(1).max(20000).default(300),
    /**
     * Master switch for commercial limits: per-plan daily AI quota, hourly AI rate limit and
     * per-plan caps on active goals/projects/tasks/routines. Defaults to false (limits off) so
     * development and early use are never blocked. Set ENFORCE_PLAN_LIMITS=true to re-enable.
     * Usage is still recorded for reporting while limits are off.
     */
    ENFORCE_PLAN_LIMITS: boolFromString.default(false),
    /**
     * Read-only chat requests: the server runs the routed read tools itself and the model
     * answers in a single call without tool schemas (fewer round trips and tokens).
     * Set AI_CHAT_PREFETCH=false to fall back to model-driven tool calling.
     */
    AI_CHAT_PREFETCH: boolFromString.default(true),
    AI_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(40),
    /** Durable per-user daily cap across API and Worker processes; each actual GapGPT request consumes one unit. */
    AI_USER_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).max(10000).default(100),
    /** Configure against the active provider/model pricing. Zero means cost reporting stays unpriced. */
    AI_INPUT_PRICE_PER_MILLION_USD: z.coerce.number().min(0).max(100000).default(0),
    AI_OUTPUT_PRICE_PER_MILLION_USD: z.coerce.number().min(0).max(100000).default(0),
    /** JSON map keyed by "gapgpt:model" or "gapgpt:*". Rates are USD per million tokens. */
    AI_MODEL_PRICING_JSON: z.string().default("{}"),
    AI_USAGE_EVENT_RETENTION_DAYS: z.coerce.number().int().min(30).max(730).default(90),

    /** Per-process protection for outbound model calls. Shared/global limits require a shared store. */
    AI_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().min(1).max(64).default(2),
    AI_MAX_QUEUED_REQUESTS: z.coerce.number().int().min(0).max(1000).default(100),
    AI_CONCURRENCY_WAIT_MS: z.coerce.number().int().min(0).max(180000).default(90000),
    /** Process-local provider availability protection; not a distributed circuit registry. */
    AI_PROVIDER_CIRCUIT_BREAKER_ENABLED: boolFromString.default(true),
    AI_PROVIDER_CIRCUIT_BREAKER_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(20).default(3),
    AI_PROVIDER_CIRCUIT_BREAKER_OPEN_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
    /** Hard character cap over the serialized model input; avoids runaway context/cost. */
    AI_MAX_INPUT_CHARS: z.coerce.number().int().min(8000).max(500000).default(80000),
    AI_CHAT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(128).max(8192).default(1200),
    AI_AGENT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(128).max(8192).default(1024),
    AI_STRUCTURED_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(128).max(8192).default(3072),
    AI_MAX_TOOL_CALLS_PER_ROUND: z.coerce.number().int().min(1).max(20).default(4),
    /** Bounded multi-step Agent Center execution budget. */
    AI_AGENT_MAX_TOOL_ROUNDS: z.coerce.number().int().min(2).max(24).default(12),
    AI_AGENT_MAX_TOTAL_TOOL_CALLS: z.coerce.number().int().min(4).max(100).default(40),
    AI_AGENT_MAX_CLARIFICATIONS: z.coerce.number().int().min(1).max(8).default(3),

    AI_PROVIDER: z.enum(["mock", "gapgpt"]).default("gapgpt"),
    /** Optional GapGPT model overrides for adaptive chat profiles. Omit to use GAPGPT_MODEL. */
    AI_CHAT_FAST_MODEL: z.string().trim().min(1).optional(),
    AI_CHAT_BALANCED_MODEL: z.string().trim().min(1).optional(),
    AI_CHAT_REASONING_MODEL: z.string().trim().min(1).optional(),
    /** Independent Agent Center model overrides; fast must support reliable function/tool calling. */
    AI_AGENT_FAST_MODEL: z.string().trim().min(1).optional(),
    AI_AGENT_BALANCED_MODEL: z.string().trim().min(1).optional(),
    AI_AGENT_REASONING_MODEL: z.string().trim().min(1).optional(),
    /** Agent-specific model overrides remain inactive until live tool/quality benchmarks pass. */
    AI_AGENT_MODEL_PROFILES_VERIFIED: boolFromString.default(false),
    /** GapGPT is the only production model provider. */
    GAPGPT_API_KEY: z.string().min(1).optional(),
    GAPGPT_BASE_URL: z.string().url().default("https://api.gapgpt.app/v1"),
    GAPGPT_MODEL: z.string().min(1).default("gpt-5.6-terra"),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(60000),
    /** Optional GapGPT reasoning effort. Unset keeps the model/provider default; "off" omits the parameter. */
    AI_REASONING_EFFORT: z.enum(["off", "low", "medium", "high"]).optional(),

    /** Durable Agent Center queue polling and per-process concurrency. */
    AGENT_WORKER_POLL_MS: z.coerce.number().int().min(250).max(30000).default(1000),
    AGENT_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),

    /** Optional Web Push application-server keys. Generate with scripts/generate-vapid-keys.mjs. */
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().min(3).optional(),
  })
  .superRefine((value, ctx) => {
    const googleConfigured = Boolean(value.GOOGLE_CALENDAR_CLIENT_ID || value.GOOGLE_CALENDAR_CLIENT_SECRET);
    if (Boolean(value.GOOGLE_CALENDAR_CLIENT_ID) !== Boolean(value.GOOGLE_CALENDAR_CLIENT_SECRET)) {
      ctx.addIssue({ code: "custom", path: ["GOOGLE_CALENDAR_CLIENT_SECRET"], message: "Google Calendar client ID and secret must be configured together" });
    }
    if (value.CALENDAR_WEBHOOK_PUBLIC_URL && value.NODE_ENV === "production") {
      try {
        if (new URL(value.CALENDAR_WEBHOOK_PUBLIC_URL).protocol !== "https:") {
          ctx.addIssue({ code: "custom", path: ["CALENDAR_WEBHOOK_PUBLIC_URL"], message: "Calendar push webhook URL must use HTTPS in production" });
        }
      } catch {
        ctx.addIssue({ code: "custom", path: ["CALENDAR_WEBHOOK_PUBLIC_URL"], message: "Calendar push webhook URL must be a valid URL" });
      }
    }
    const microsoftConfigured = Boolean(value.MICROSOFT_CALENDAR_CLIENT_ID || value.MICROSOFT_CALENDAR_CLIENT_SECRET);
    if (Boolean(value.MICROSOFT_CALENDAR_CLIENT_ID) !== Boolean(value.MICROSOFT_CALENDAR_CLIENT_SECRET)) {
      ctx.addIssue({ code: "custom", path: ["MICROSOFT_CALENDAR_CLIENT_SECRET"], message: "Microsoft Calendar client ID and secret must be configured together" });
    }
    if (googleConfigured || microsoftConfigured) {
      if (!value.INTEGRATION_TOKEN_ENCRYPTION_KEY) {
        ctx.addIssue({ code: "custom", path: ["INTEGRATION_TOKEN_ENCRYPTION_KEY"], message: "A dedicated token encryption key is required when calendar OAuth is configured" });
      } else {
        try {
          if (!/^[A-Za-z0-9_-]{43}$/.test(value.INTEGRATION_TOKEN_ENCRYPTION_KEY)) throw new Error("invalid base64url shape");
          if (Buffer.from(value.INTEGRATION_TOKEN_ENCRYPTION_KEY, "base64url").length !== 32) throw new Error("invalid key size");
        } catch {
          ctx.addIssue({ code: "custom", path: ["INTEGRATION_TOKEN_ENCRYPTION_KEY"], message: "INTEGRATION_TOKEN_ENCRYPTION_KEY must be a 32-byte base64url value" });
        }
      }
    }

    try {
      const databaseUrl = new URL(value.DATABASE_URL);
      if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol) || !databaseUrl.hostname || databaseUrl.pathname.length <= 1) {
        ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "DATABASE_URL must be a PostgreSQL connection URL with a database name" });
      }
    } catch {
      ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "DATABASE_URL must be a valid PostgreSQL connection URL" });
    }

    if (value.EMAIL_FROM) {
      const senderAddress = value.EMAIL_FROM.match(/<([^>]+)>/)?.[1] ?? value.EMAIL_FROM;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderAddress)) {
        ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "EMAIL_FROM must be an email address or a display name followed by an email address" });
      }
    }

    if (value.AUTH_REQUIRE_VERIFIED_EMAIL && value.EMAIL_PROVIDER !== "resend") {
      ctx.addIssue({ code: "custom", path: ["EMAIL_PROVIDER"], message: "A transactional email provider is required when email verification is mandatory" });
    }

    if (value.EMAIL_PROVIDER === "resend") {
      if (!value.RESEND_API_KEY) {
        ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "RESEND_API_KEY is required when EMAIL_PROVIDER=resend" });
      }
      if (!value.EMAIL_FROM) {
        ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "EMAIL_FROM is required when EMAIL_PROVIDER=resend" });
      }
      if (!value.EMAIL_OUTBOX_ENCRYPTION_KEY) {
        ctx.addIssue({ code: "custom", path: ["EMAIL_OUTBOX_ENCRYPTION_KEY"], message: "EMAIL_OUTBOX_ENCRYPTION_KEY is required when EMAIL_PROVIDER=resend" });
      } else {
        try {
          if (!/^[A-Za-z0-9_-]{43}$/.test(value.EMAIL_OUTBOX_ENCRYPTION_KEY)) throw new Error("invalid base64url shape");
          const key = Buffer.from(value.EMAIL_OUTBOX_ENCRYPTION_KEY, "base64url");
          if (key.length !== 32) throw new Error("invalid key size");
        } catch {
          ctx.addIssue({ code: "custom", path: ["EMAIL_OUTBOX_ENCRYPTION_KEY"], message: "EMAIL_OUTBOX_ENCRYPTION_KEY must be a 32-byte base64url value" });
        }
      }
    }

    if (value.NODE_ENV === "production") {
      if (!value.AUTH_REQUIRE_VERIFIED_EMAIL) {
        ctx.addIssue({ code: "custom", path: ["AUTH_REQUIRE_VERIFIED_EMAIL"], message: "Email verification must be required in production" });
      }
      if (!value.ENFORCE_PLAN_LIMITS) {
        ctx.addIssue({ code: "custom", path: ["ENFORCE_PLAN_LIMITS"], message: "Commercial plan limits must be enabled in production" });
      }
      if (value.RESEND_API_KEY && /^(REPLACE_|CHANGE_ME|CHANGEME)/i.test(value.RESEND_API_KEY)) {
        ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "Replace the Resend example key before production startup" });
      }
      if (value.EMAIL_FROM && /example\.com|your-verified-domain\.com|REPLACE_|CHANGE_ME/i.test(value.EMAIL_FROM)) {
        ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "Configure a verified sender domain before production startup" });
      }
      const publicHost = new URL(value.PUBLIC_APP_URL).hostname;
      if (new URL(value.PUBLIC_APP_URL).protocol !== "https:" || ["localhost", "127.0.0.1"].includes(publicHost) || /(^|\.)example\.com$/i.test(publicHost)) {
        ctx.addIssue({ code: "custom", path: ["PUBLIC_APP_URL"], message: "PUBLIC_APP_URL must use HTTPS and point to the real public application domain in production" });
      }
      const publicApiHost = new URL(value.PUBLIC_API_URL).hostname;
      if (new URL(value.PUBLIC_API_URL).protocol !== "https:" || ["localhost", "127.0.0.1"].includes(publicApiHost) || /(^|\.)example\.com$/i.test(publicApiHost)) {
        ctx.addIssue({ code: "custom", path: ["PUBLIC_API_URL"], message: "PUBLIC_API_URL must use HTTPS and point to the real public API domain in production" });
      }
      if (/^(REPLACE_|CHANGE_ME|CHANGEME)/i.test(value.JWT_ACCESS_SECRET)) {
        ctx.addIssue({ code: "custom", path: ["JWT_ACCESS_SECRET"], message: "Replace the JWT_ACCESS_SECRET example value before production startup" });
      }
      if (/REPLACE_|CHANGE_ME|CHANGEME/i.test(value.DATABASE_URL)) {
        ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "Replace the DATABASE_URL example credentials before production startup" });
      }
      const selectedApiKey = value.AI_PROVIDER === "gapgpt" ? value.GAPGPT_API_KEY : undefined;
      if (selectedApiKey && /^(REPLACE_|CHANGE_ME|CHANGEME)/i.test(selectedApiKey)) {
        ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "Replace the selected AI provider API key example value before production startup" });
      }
    }

    let parsedModelPricing: unknown;
    try {
      parsedModelPricing = JSON.parse(value.AI_MODEL_PRICING_JSON);
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["AI_MODEL_PRICING_JSON"],
        message: "AI_MODEL_PRICING_JSON must be valid JSON",
      });
    }
    if (parsedModelPricing !== undefined) {
      const pricingResult = aiModelPricingCatalogSchema.safeParse(parsedModelPricing);
      if (!pricingResult.success) {
        ctx.addIssue({
          code: "custom",
          path: ["AI_MODEL_PRICING_JSON"],
          message: "Each pricing entry must contain non-negative inputUsdPerMillionTokens and outputUsdPerMillionTokens",
        });
      } else {
        for (const key of Object.keys(pricingResult.data)) {
          if (!/^(gapgpt|mock):.+$/.test(key)) {
            ctx.addIssue({
              code: "custom",
              path: ["AI_MODEL_PRICING_JSON"],
              message: `Invalid pricing key "${key}". Use provider:model or provider:*`,
            });
          }
        }
      }
    }

    if (value.AI_PROVIDER === "gapgpt" && !value.GAPGPT_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["GAPGPT_API_KEY"],
        message: "GAPGPT_API_KEY is required when AI_PROVIDER=gapgpt",
      });
    }
    try {
      if (new URL(value.GAPGPT_BASE_URL).protocol !== "https:") {
        ctx.addIssue({
          code: "custom",
          path: ["GAPGPT_BASE_URL"],
          message: "GAPGPT_BASE_URL must use HTTPS",
        });
      }
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["GAPGPT_BASE_URL"],
        message: "GAPGPT_BASE_URL must be a valid HTTPS URL",
      });
    }
    if (Boolean(value.VAPID_PUBLIC_KEY) !== Boolean(value.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["VAPID_PRIVATE_KEY"],
        message: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured together",
      });
    }
    if (value.VAPID_PUBLIC_KEY && value.VAPID_PRIVATE_KEY) {
      const subject = value.VAPID_SUBJECT;
      const validMailto = Boolean(subject && /^mailto:[^\s@]+@[^\s@]+$/.test(subject));
      let validHttps = false;
      if (subject && !validMailto) {
        try { validHttps = new URL(subject).protocol === "https:"; } catch { validHttps = false; }
      }
      if (!validMailto && !validHttps) {
        ctx.addIssue({ code: "custom", path: ["VAPID_SUBJECT"], message: "VAPID_SUBJECT must be a valid mailto: contact or an HTTPS URL when Web Push is enabled" });
      }
      const publicBytes = Buffer.from(value.VAPID_PUBLIC_KEY, "base64url");
      const privateBytes = Buffer.from(value.VAPID_PRIVATE_KEY, "base64url");
      if (publicBytes.length !== 65 || publicBytes[0] !== 4) {
        ctx.addIssue({ code: "custom", path: ["VAPID_PUBLIC_KEY"], message: "VAPID public key must be a base64url P-256 uncompressed public key" });
      }
      if (privateBytes.length !== 32) {
        ctx.addIssue({ code: "custom", path: ["VAPID_PRIVATE_KEY"], message: "VAPID private key must be a 32-byte base64url P-256 private key" });
      }
      if (publicBytes.length === 65 && publicBytes[0] === 4 && privateBytes.length === 32) {
        try {
          const ecdh = createECDH("prime256v1");
          ecdh.setPrivateKey(privateBytes);
          if (!timingSafeEqual(ecdh.getPublicKey(), publicBytes)) {
            ctx.addIssue({ code: "custom", path: ["VAPID_PRIVATE_KEY"], message: "VAPID public and private keys do not form a matching pair" });
          }
        } catch {
          ctx.addIssue({ code: "custom", path: ["VAPID_PRIVATE_KEY"], message: "VAPID private key is not a valid P-256 scalar" });
        }
      }
    }
    if (value.NODE_ENV !== "test" && value.AI_PROVIDER === "mock") {
      ctx.addIssue({
        code: "custom",
        path: ["AI_PROVIDER"],
        message: "The mock AI provider is test-only. Configure a real provider and API key for development and production",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Validates raw environment variables once, at startup.
 * If anything is invalid the process fails fast with a readable message.
 */
export function loadEnv(source: NodeJS.ProcessEnv): Env {
  // A line such as `GAPGPT_API_KEY=` in .env means "not set", not "empty value".
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const result = envSchema.safeParse(cleaned);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }

  return result.data;
}

export const env = loadEnv(process.env);
