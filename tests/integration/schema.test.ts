import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, inject, it } from "vitest";
import { Prisma } from "../../src/generated/prisma/client";
import { MODEL_SCOPES } from "../../src/server/data/models";
import { createDbClient } from "../../src/server/db";

const db = createDbClient(inject("databaseUrl"));
afterAll(() => db.$disconnect());

const schema = readFileSync(
  fileURLToPath(new URL("../../prisma/schema.prisma", import.meta.url)),
  "utf8",
);

function tableOf(model: string): string {
  const block = schema.match(new RegExp(`^model ${model} \\{[\\s\\S]*?^\\}`, "m"));
  return block?.[0].match(/@@map\("([^"]+)"\)/)?.[1] ?? model;
}

const tenantTables = Object.entries(MODEL_SCOPES)
  .filter(([, scope]) => scope.kind === "tenant")
  .map(([model]) => tableOf(model));
const rootTable = tableOf("Workspace");
const childTables = tenantTables.filter((table) => table !== rootTable);

interface ForeignKey {
  table: string;
  target: string;
  columns: string[];
  targetColumns: string[];
  onDelete: string;
}

/** Tenant-to-tenant foreign keys that could cross workspaces or cascade. */
function unsafeForeignKeys(keys: ForeignKey[]): ForeignKey[] {
  return keys.filter((key) => {
    if (!childTables.includes(key.table)) return false;
    if (!tenantTables.includes(key.target)) return false;
    const targetColumn = key.target === rootTable ? "id" : "workspace_id";
    const position = key.columns.indexOf("workspace_id");
    return (
      position === -1 ||
      key.targetColumns[position] !== targetColumn ||
      key.onDelete !== "r"
    );
  });
}

describe("schema", () => {
  it("classifies every Prisma model", () => {
    expect(Object.keys(MODEL_SCOPES).sort()).toEqual(
      Object.values(Prisma.ModelName).sort(),
    );
  });

  it("gives every tenant table a required workspace_id, unique with id", async () => {
    expect(childTables).toContain("memberships");
    for (const table of childTables) {
      const columns = await db.$queryRaw<{ is_nullable: string }[]>`
        SELECT is_nullable::text FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${table}
          AND column_name = 'workspace_id'`;
      expect(columns, table).toEqual([{ is_nullable: "NO" }]);

      const indexes = await db.$queryRaw<{ indexdef: string }[]>`
        SELECT indexdef::text FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = ${table}`;
      expect(
        indexes.some((i) =>
          /UNIQUE INDEX .*\(workspace_id, id\)$/.test(i.indexdef),
        ),
        table,
      ).toBe(true);
    }
  });

  it("includes workspace_id in every foreign key between tenant tables", async () => {
    const keys = await db.$queryRaw<ForeignKey[]>`
      SELECT c.conrelid::regclass::text AS "table",
             c.confrelid::regclass::text AS "target",
             c.confdeltype::text AS "onDelete",
             ARRAY(SELECT a.attname::text
                   FROM unnest(c.conkey) WITH ORDINALITY k(n, i)
                   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n
                   ORDER BY k.i) AS "columns",
             ARRAY(SELECT a.attname::text
                   FROM unnest(c.confkey) WITH ORDINALITY k(n, i)
                   JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n
                   ORDER BY k.i) AS "targetColumns"
      FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`;

    expect(keys.map((k) => k.table)).toContain("memberships");
    expect(unsafeForeignKeys(keys)).toEqual([]);
  });

  it("would catch an unscoped or cascading tenant foreign key", () => {
    const good = {
      table: "memberships",
      target: "memberships",
      columns: ["workspace_id", "parent_id"],
      targetColumns: ["workspace_id", "id"],
      onDelete: "r",
    };
    const unscoped = { ...good, columns: ["parent_id"], targetColumns: ["id"] };
    const cascading = { ...good, onDelete: "c" };

    expect(unsafeForeignKeys([good, unscoped, cascading])).toEqual([
      unscoped,
      cascading,
    ]);
  });
});

describe("migrations", () => {
  // Prisma does not compare check constraints, so users_email_lowercase is
  // covered by its own test in isolation.test.ts.
  it("produce exactly the schema in schema.prisma", () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        createRequire(import.meta.url).resolve("prisma/build/index.js"),
        "migrate",
        "diff",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
        "--exit-code",
      ],
      {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        env: { ...process.env, DATABASE_URL: inject("databaseUrl") },
        encoding: "utf8",
      },
    );
    // 0 = no difference, 2 = drift, 1 = the command failed.
    expect(status, `${stdout}
${stderr}`).toBe(0);
  });
});
