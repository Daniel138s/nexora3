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
