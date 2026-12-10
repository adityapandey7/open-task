import { rm } from "node:fs/promises";
import { dropDatabase } from "../tests/support/test-database.ts";

export default async function teardown() {
  await rm(process.env.E2E_FILE_STORAGE_DIR!, { recursive: true, force: true });
  await dropDatabase(
    process.env.E2E_DATABASE_URL!,
    process.env.E2E_CONFIGURED_DATABASE_URL!,
  );
}
