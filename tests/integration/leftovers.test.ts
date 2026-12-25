// The sweep of what killed test runs left behind (E00 S99), on the real server.
// Every call gets its options from only() below, which knows just the databases this
// file made and its own directory, so it can never remove anything else.
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import {
  SAFE_AGE_MS,
  sweepBeforeRun,
  sweepLeftovers,
  type SweepOptions,
} from "../support/leftovers";
import {
  createDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
  randomUploadFolderName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const HOUR = 60 * 60 * 1000;
const created: string[] = [];
let admin: pg.Client;
let directory = "";

function only(names: string[]) {
  for (const name of names) expect(created).toContain(name);
  expect(directory).not.toBe("");
  return { databases: new RegExp(`^(${names.join("|")})$`), directory };
}

const sweep = (
  names: string[],
  options: Omit<SweepOptions, "databases" | "directory"> = {},
  // The sweep's own limit is short so that it never holds up a test run. These
  // tests are about what it removes, and a busy disk can take longer than that
  // to delete a database.
) => sweepLeftovers(configured, { timeLimitMs: 40_000, ...options, ...only(names) });

/** A database made the way a test run makes it. */
async function newDatabase() {
  const name = randomDatabaseName("test");
  created.push(name);
  await createDatabase(databaseUrl(configured, name), configured);
  return name;
}

const comment = (name: string, text: string | null) =>
  admin.query(
    `COMMENT ON DATABASE "${name}" IS ${text === null ? "NULL" : pg.escapeLiteral(text)}`,
  );

/** One that a run left behind this long ago. */
async function oldDatabase(ageMs = SAFE_AGE_MS + HOUR) {
  const name = await newDatabase();
  const at = new Date(Date.now() - ageMs).toISOString().replace(/\.\d+Z$/, "Z");
  await comment(name, `Made by the test tools at ${at}`);
  return name;
}

async function existing(names: string[]) {
  const { rows } = await admin.query<{ name: string }>(
    "SELECT datname::text AS name FROM pg_database WHERE datname = ANY($1)",
    [names],
  );
  return names.filter((name) => rows.some((row) => row.name === name));
}

async function connect(name: string) {
  const client = new pg.Client({ connectionString: databaseUrl(configured, name) });
  await client.connect();
  return client;
}

beforeAll(async () => {
  admin = await connect("postgres");
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = "";
});

afterAll(async () => {
  await admin.end();
  for (const name of created) await dropDatabase(databaseUrl(configured, name), configured);
});

const newDirectory = async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-leftovers-"));
};

describe("databases", () => {
  it("only lists, unless told to drop", async () => {
    await newDirectory();
    const name = await oldDatabase();

    const found = await sweep([name]);

    expect(found).toMatchObject([{ kind: "database", name, status: "old" }]);
    expect(await existing([name])).toEqual([name]);
  });

  it("drops an old one and leaves every other", async () => {
    await newDirectory();
    const old = await oldDatabase();
    const young = await newDatabase();
    const almost = await oldDatabase(SAFE_AGE_MS - HOUR);
    const annotated = await oldDatabase();
    await comment(annotated, "keep this one");
    const connected = await oldDatabase();
    const client = await connect(connected);
    // Old and unused too, but its name is not one the sweep looks for.
    const other = await oldDatabase();

    try {
      const found = await sweep([old, young, almost, annotated, connected], { drop: true });

      expect(Object.fromEntries(found.map((item) => [item.name, item.status]))).toEqual({
        [old]: "removed",
        [young]: "too young",
        [almost]: "too young",
        [annotated]: "age unknown",
        [connected]: "in use",
      });
      expect(await existing([old, young, almost, annotated, connected, other])).toEqual([
        young,
        almost,
        annotated,
        connected,
        other,
      ]);
      expect((await client.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    } finally {
      await client.end();
    }
  });

  it("are dropped at the start of a run, which says so in one line", async () => {
    await newDirectory();
    const name = await oldDatabase();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    vi.stubEnv("TEST_DB_SWEEP", "off");
    await sweepBeforeRun(configured, only([name]));
    expect(await existing([name])).toEqual([name]);

    vi.stubEnv("TEST_DB_SWEEP", "");
    await sweepBeforeRun(configured, only([name]));
    expect(await existing([name])).toEqual([]);

    await sweepBeforeRun(configured, only([name]));
    expect(log.mock.calls).toEqual([["[test sweep] removed from earlier runs: 1"]]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("without a comment, takes the age from the server's files", async () => {
    await newDirectory();
    const name = await newDatabase();
    await comment(name, null);

    const [young] = await sweep([name], { drop: true });
    expect(young).toMatchObject({ status: "too young" });
    expect(young.ageMs).toBeGreaterThanOrEqual(0);
    expect(young.ageMs).toBeLessThan(HOUR);
    expect(await existing([name])).toEqual([name]);

    expect(await sweep([name], { drop: true, minAgeMs: 0 })).toMatchObject([
      { status: "removed" },
    ]);
    expect(await existing([name])).toEqual([]);
  });

  it("does not drop one that gets a connection after it was listed", async () => {
    await newDirectory();
    const name = await oldDatabase();
    const statements: string[] = [];
    let client: pg.Client | undefined;
    const query = pg.Client.prototype.query;
    vi.spyOn(pg.Client.prototype, "query").mockImplementation(async function (
      this: pg.Client,
      ...args: unknown[]
    ) {
      const text = String(args[0]);
      if (text.startsWith("DROP DATABASE")) {
        statements.push(text);
        client = await connect(name);
      }
      return Reflect.apply(query, this, args);
    } as never);

    try {
      const found = await sweep([name], { drop: true });

      expect(found).toMatchObject([
        { status: "failed", reason: expect.stringContaining("being accessed by other users") },
      ]);
      expect(statements).toEqual([`DROP DATABASE IF EXISTS "${name}"`]);
      expect(await existing([name])).toEqual([name]);
      expect((await client!.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
    } finally {
      await client?.end();
    }
  });
});

describe("upload folders", () => {
  const setAge = (path: string, ageMs: number) => {
    const time = new Date(Date.now() - ageMs);
    return utimes(path, time, time);
  };
  const newFolder = async (name: string, ageMs: number) => {
    await mkdir(join(directory, name));
    await writeFile(join(directory, name, "file"), "content");
    await setAge(join(directory, name), ageMs);
    return name;
  };
  let none: string;
  beforeAll(async () => {
    none = await newDatabase();
  });

  it("removes an old one, and never what a link points at", async () => {
    await newDirectory();
    const old = await newFolder(randomUploadFolderName(), SAFE_AGE_MS + HOUR);
    const young = await newFolder(randomUploadFolderName(), SAFE_AGE_MS - HOUR);
    const similar = await newFolder(`${randomUploadFolderName()}-mine`, SAFE_AGE_MS + HOUR);
    const outside = await newFolder("outside", SAFE_AGE_MS + HOUR);
    await symlink(join(directory, outside), join(directory, old, "link"), "junction");
    await setAge(join(directory, old), SAFE_AGE_MS + HOUR);

    const dry = (await sweep([none])).filter((item) => item.kind === "upload folder");
    expect(dry.find((item) => item.name === old)?.status).toBe("old");
    expect(await readdir(directory)).toContain(old);

    const found = (await sweep([none], { drop: true })).filter(
      (item) => item.kind === "upload folder",
    );

    expect(Object.fromEntries(found.map((item) => [item.name, item.status]))).toEqual({
      [old]: "removed",
      [young]: "too young",
    });
    expect((await readdir(directory)).sort()).toEqual([young, similar, outside].sort());
    expect(await readFile(join(directory, outside, "file"), "utf8")).toBe("content");
  });

  it("leaves a link and a file that have such a name", async () => {
    await newDirectory();
    const outside = await newFolder("outside", SAFE_AGE_MS + HOUR);
    const link = randomUploadFolderName();
    await symlink(join(directory, outside), join(directory, link), "junction");
    const file = randomUploadFolderName();
    await writeFile(join(directory, file), "content");

    // An age of 0, so that only their kind can save them.
    const found = await sweep([none], { drop: true, minAgeMs: 0 });

    expect(found.filter((item) => item.kind === "upload folder")).toEqual([]);
    expect((await readdir(directory)).sort()).toEqual([outside, link, file].sort());
    expect(await readFile(join(directory, outside, "file"), "utf8")).toBe("content");
  });
});
