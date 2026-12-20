import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultTestDatabaseUrl =
  "postgresql://postgres:postgres@localhost:5432/nexora_test?schema=public";

export default function setup() {
  const url = process.env.TEST_DATABASE_URL?.trim() || defaultTestDatabaseUrl;

  let dbName: string;
  try {
    dbName = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ""));
  } catch {
    throw new Error("Refusing to run tests: TEST_DATABASE_URL is not a valid PostgreSQL URL.");
  }

  // Tests TRUNCATE every table. Refuse to run against anything that is not
  // clearly a test database, so a wrong .env can never wipe real data.
  if (!dbName.toLowerCase().includes("test")) {
    throw new Error(`Refusing to run tests: database "${dbName}" does not look like a test database.`);
  }
  const hostname = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1", "postgres"].includes(hostname)) {
    throw new Error(`Refusing to run tests against non-local database host "${hostname}".`);
  }

  if (process.env.TEST_DATABASE_DISPOSABLE !== "1") {
    throw new Error(
      "Refusing to run database-backed Vitest setup without TEST_DATABASE_DISPOSABLE=1. "
      + "Use the repository CI PostgreSQL service or an explicitly disposable local PostgreSQL instance.",
    );
  }
  if (process.env.CI === "true") {
    const parsed = new URL(url);
    if (process.env.GITHUB_ACTIONS !== "true" || parsed.hostname !== "localhost" || dbName !== "nexora_test") {
      throw new Error("CI database isolation check failed; expected this workflow's disposable PostgreSQL service and nexora_test database.");
    }
  }

  if (process.env.SKIP_DB_MIGRATE === "1") return;

  execSync("npx prisma migrate deploy", {
    cwd: apiRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: url,
      TEST_DATABASE_URL: url,
    },
  });
}
