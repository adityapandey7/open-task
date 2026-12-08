import type { TestProject } from "vitest/node";
import { testDatabaseUrl } from "../support/env.ts";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database.ts";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    configuredDatabaseUrl: string;
  }
}

/** One fresh database per test run, dropped when the run ends. */
export default async function setup(project: TestProject) {
  const configured = testDatabaseUrl();
  const url = databaseUrl(configured, randomDatabaseName("test"));
  await createMigratedDatabase(url, configured);
  project.provide("databaseUrl", url);
  project.provide("configuredDatabaseUrl", configured);

  return () => dropDatabase(url, configured);
}
