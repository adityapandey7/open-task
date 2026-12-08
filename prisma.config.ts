import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma does not read .env itself. Variables already set take precedence.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Left unset when there is no DATABASE_URL so that `prisma generate` still works.
  datasource: { url: process.env.DATABASE_URL },
});
