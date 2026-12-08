import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * DATABASE_URL for test tooling: the environment, then .env, then the local
 * development values in .env.example, so a clean checkout can run the tests.
 */
export function testDatabaseUrl(): string {
  for (const name of [".env", ".env.example"]) {
    const file = fileURLToPath(new URL(`../../${name}`, import.meta.url));
    // loadEnvFile never overrides a variable that is already set.
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  return url;
}
