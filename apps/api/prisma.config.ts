import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";

const apiRoot = dirname(fileURLToPath(import.meta.url));
const localEnvFile = resolve(apiRoot, ".env");

// Resolve the API environment relative to this file, not process.cwd().
// `npm --prefix apps/api ...` may be launched from the repository root.
try {
  process.loadEnvFile(localEnvFile);
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

const databaseUrl = process.env.DATABASE_URL?.trim();
const prismaCommand = process.argv.slice(2);
const commandNeedsDatabase = prismaCommand.some((argument) => ["migrate", "db", "studio"].includes(argument));

if (!databaseUrl && commandNeedsDatabase) {
  throw new Error(
    [
      "DATABASE_URL is not configured for this Prisma command.",
      "For local development, copy apps/api/.env.example to apps/api/.env",
      "and set the PostgreSQL credentials, or provide DATABASE_URL in the shell.",
    ].join("\n"),
  );
}

export default defineConfig({
  schema: resolve(apiRoot, "prisma/schema.prisma"),
  migrations: { path: resolve(apiRoot, "prisma/migrations") },
  // `prisma generate` does not need a database URL. Connection commands are
  // guarded above and fail with a setup-specific message if it is missing.
  datasource: { url: databaseUrl ?? "" },
});
