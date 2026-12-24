import { afterAll, describe, expect, inject, it } from "vitest";
import { createDbClient } from "../../src/server/db";
import {
  createDatabase,
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  migrate,
  randomDatabaseName,
} from "../support/test-database";

const runUrl = inject("databaseUrl");
const configuredUrl = inject("configuredDatabaseUrl");
const extraDatabases: string[] = [];

function newDatabaseUrl() {
  const url = databaseUrl(configuredUrl, randomDatabaseName("test"));
  extraDatabases.push(url);
  return url;
}

async function tables(url: string) {
  const db = createDbClient(url);
  try {
    const rows = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename::text FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
    return rows.map((row) => row.tablename);
  } finally {
    await db.$disconnect();
  }
}

afterAll(async () => {
  for (const url of extraDatabases) await dropDatabase(url, configuredUrl);
});

describe("migrations", () => {
  it("apply the schema to an empty database", async () => {
    const url = newDatabaseUrl();
    await createDatabase(url, configuredUrl);
    expect(await tables(url)).toEqual([]);

    migrate(url);

    expect(await tables(url)).toEqual([
      "_prisma_migrations",
      "activity_entries",
      "allowed_senders",
      "app_meta",
      "approval_link_tokens",
      "approval_messages",
      "approvals",
      "capture_addresses",
      "checklist_items",
      "client_companies",
      "client_managers",
      "comment_mentions",
      "comments",
      "consent_records",
      "custom_field_options",
      "custom_field_values",
      "custom_fields",
      "data_requests",
      "deliverables",
      "email_changes",
      "former_details",
      "import_batches",
      "import_rows",
      "inbound_messages",
      "invitations",
      "memberships",
      "mode_notices",
      "notification_preferences",
      "notifications",
      "outbound_emails",
      "outbound_whatsapp",
      "projects",
      "rate_limits",
      "recurrence_rules",
      "recurrence_runs",
      "saved_views",
      "scheduled_jobs",
      "sessions",
      "sign_up_requests",
      "tags",
      "task_statuses",
      "task_tags",
      "task_watchers",
      "tasks",
      "users",
      "verification_tokens",
      "workspace_deletions",
      "workspace_exports",
      "workspaces",
    ]);
  });

  it("leave the run's database ready for the Prisma client", async () => {
    const db = createDbClient(runUrl);
    try {
      await db.appMeta.create({ data: { key: "ready", value: "yes" } });
      expect(
        await db.appMeta.findUnique({ where: { key: "ready" } }),
      ).toMatchObject({ value: "yes" });
    } finally {
      await db.$disconnect();
    }
  });
});

describe("test run isolation", () => {
  it("does not let one run see another run's data", async () => {
    // Set up two databases the same way global setup does for two runs.
    const firstUrl = newDatabaseUrl();
    const secondUrl = newDatabaseUrl();
    expect(firstUrl).not.toEqual(secondUrl);
    await createMigratedDatabase(firstUrl, configuredUrl);
    await createMigratedDatabase(secondUrl, configuredUrl);

    const first = createDbClient(firstUrl);
    const second = createDbClient(secondUrl);
    try {
      await first.appMeta.create({ data: { key: "owner", value: "first" } });
      expect(await second.appMeta.count()).toBe(0);

      await second.appMeta.create({ data: { key: "owner", value: "second" } });
      expect(await first.appMeta.findMany()).toMatchObject([{ value: "first" }]);
    } finally {
      await first.$disconnect();
      await second.$disconnect();
    }
  });
});
