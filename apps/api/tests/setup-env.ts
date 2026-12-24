import "node:process";

// Runs in each Vitest worker before test modules are imported.
// Keep tests isolated from the development database and real AI credentials.
const defaultTestDatabaseUrl =
  "postgresql://postgres:postgres@localhost:5432/nexora_test?schema=public";
const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim() || defaultTestDatabaseUrl;

let databaseName: string;
try {
  databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\/+/, ""));
} catch {
  throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL connection URL.");
}
if (!databaseName.toLowerCase().includes("test")) {
  throw new Error(
    `Refusing to run tests against database "${databaseName}". Use a dedicated database whose name contains "test".`,
  );
}

process.env.NODE_ENV = "test";
process.env.TEST_DATABASE_URL = testDatabaseUrl;
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_ACCESS_SECRET = "test-secret-test-secret-test-secret-1234";
process.env.AI_PROVIDER = "mock";
process.env.ENFORCE_PLAN_LIMITS = "true";
process.env.LOG_LEVEL = "silent";
// Deterministic test-only key for encrypted calendar token fixtures. Provider
// OAuth remains disabled unless provider client credentials are configured.
// Always override any local .env value so deterministic tests never consume a real token-encryption key.
process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 0x43).toString("base64url");
for (const key of ["GAPGPT_API_KEY"]) {
  delete process.env[key];
}

export {};
