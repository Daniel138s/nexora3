import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const apiRoot = dirname(fileURLToPath(import.meta.url));
const localEnvFile = resolve(apiRoot, ".env");

// Load optional local settings from apps/api/.env even when Vitest is launched
// from the repository root via `npm --prefix apps/api ...`.
try {
  process.loadEnvFile(localEnvFile);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const defaultTestDatabaseUrl =
  "postgresql://postgres:postgres@localhost:5432/nexora_test?schema=public";
const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim() || defaultTestDatabaseUrl;

let testDatabaseName: string;
try {
  testDatabaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\/+/, ""));
} catch {
  throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL connection URL.");
}
if (!testDatabaseName.toLowerCase().includes("test")) {
  throw new Error(
    `Refusing to run Vitest against database "${testDatabaseName}". TEST_DATABASE_URL must name a dedicated database containing "test".`,
  );
}

// Set these in the Vitest parent process before workers import application
// modules. In particular, never inherit DATABASE_URL (the development DB)
// from apps/api/.env for tests.
process.env.NODE_ENV = "test";
process.env.TEST_DATABASE_URL = testDatabaseUrl;
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_ACCESS_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.AI_PROVIDER = "mock";
process.env.ENFORCE_PLAN_LIMITS = "true";
process.env.LOG_LEVEL = "silent";
const testIntegrationTokenEncryptionKey = Buffer.alloc(32, 0x43).toString("base64url");
process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = testIntegrationTokenEncryptionKey;
for (const key of ["GAPGPT_API_KEY"]) {
  delete process.env[key];
}

export default defineConfig({
  root: apiRoot,
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.spec.ts", "src/**/*.test.ts", "src/**/*.spec.ts"],
    // Integration tests share one database, so files run one after another.
    fileParallelism: false,
    // These suites exercise cross-request races. Keep worker creation bounded.
    maxWorkers: 1,
    exclude: ["**/node_modules/**", "**/dist/**", "**/.{git,cache,output,temp}/**"],
    globalSetup: [resolve(apiRoot, "tests/global-setup.ts")],
    setupFiles: [resolve(apiRoot, "tests/setup-env.ts")],
    testTimeout: 20_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
      JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-1234",
      AI_PROVIDER: "mock",
      ENFORCE_PLAN_LIMITS: "true",
      LOG_LEVEL: "silent",
      INTEGRATION_TOKEN_ENCRYPTION_KEY: testIntegrationTokenEncryptionKey,
    },
  },
});
