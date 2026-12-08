import { dropDatabase } from "../tests/support/test-database.ts";

export default async function teardown() {
  await dropDatabase(
    process.env.E2E_DATABASE_URL!,
    process.env.E2E_CONFIGURED_DATABASE_URL!,
  );
}
