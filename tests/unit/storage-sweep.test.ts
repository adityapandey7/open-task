// E02 S108: the sweep knows every column that holds a storage key, and the local
// storage lists only what it made itself.
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { STORAGE_KEY_READERS } from "../../src/server/jobs/storage-sweep";
import { localStorage, newStorageKey, type FileStorage } from "../../src/server/storage";

/** Fields called some kind of key that name a record, not a stored file. */
const OTHER_KEYS = [
  "AppMeta.key",
  "CustomField.createKey",
  "InboundMessage.dedupeKey",
  "Notification.dedupeKey",
  "RateLimit.key",
  "SavedView.nameKey",
  "ScheduledJob.dedupeKey",
];

const LOOKS_LIKE_A_KEY =
  /key$|storage|blob|bucket|(file|photo|image|picture|logo|avatar|attachment|zip)(id|ref|path|uri|url|handle|object)?$/i;

/** "Model.field" of every text column whose name looks like a storage key. */
function suspects(schema: string): string[] {
  const found: string[] = [];
  for (const [, model, body] of schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)) {
    for (const line of body.split("\n")) {
      const field = /^\s+(\w+)\s+(String|Json)\b/.exec(line);
      if (field && LOOKS_LIKE_A_KEY.test(field[1])) found.push(`${model}.${field[1]}`);
    }
  }
  return found;
}

describe("the columns that hold a storage key", () => {
  it("are all looked up: a new one must be added to STORAGE_KEY_READERS", async () => {
    const schema = (await readFile(join(process.cwd(), "prisma/schema.prisma"), "utf8")).replaceAll("\r\n", "\n");
    const found = suspects(schema).filter((name) => !OTHER_KEYS.includes(name));
    expect(found.sort()).toEqual(Object.keys(STORAGE_KEY_READERS).sort());
  });

  it("are recognised by name", () => {
    const schema =
      "model A {\n  id String\n  photoKey String?\n  fileName String\n  storageRef String?\n  logo String\n  keys Int\n  avatarUrl String[]\n}\n";
    expect(suspects(schema)).toEqual(["A.photoKey", "A.storageRef", "A.logo", "A.avatarUrl"]);
  });

  it("are each read from the model they name", async () => {
    for (const [name, read] of Object.entries(STORAGE_KEY_READERS)) {
      const asked: unknown[] = [];
      const db = new Proxy({}, {
        get: (_, model) => ({
          findMany: async (args: unknown) => {
            asked.push(model, args);
            return [];
          },
        }),
      }) as PrismaClient;
      await read(db, ["k"]);
      const [model, field] = name.split(".");
      expect(asked, name).toEqual([
        model[0].toLowerCase() + model.slice(1),
        { where: { [field]: { in: ["k"] } }, select: { [field]: true } },
      ]);
    }
  });
});

describe("listing the local storage", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "opentask-list-"));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const listed = async (storage: FileStorage) => {
    const files = [];
    for await (const file of storage.list()) files.push(file);
    return files;
  };

  it("is empty when the folder was never made", async () => {
    expect(await listed(localStorage(join(root, "none")))).toEqual([]);
  });

  it("gives its own files with their time, and nothing else that is there", async () => {
    const directory = join(root, "files");
    const outside = join(root, "outside");
    await mkdir(directory);
    await mkdir(outside);
    const [whole, half, folder, linked] = Array.from({ length: 4 }, newStorageKey);
    const time = new Date("2026-01-02T03:04:05Z");
    await writeFile(join(directory, whole), "x");
    await utimes(join(directory, whole), time, time);
    await writeFile(join(directory, `${half}.part`), "x");
    for (const name of [".gitkeep", "notes.txt", whole.toUpperCase().slice(1), `${whole}.part.part`, `${whole}.bak`]) {
      await writeFile(join(directory, name), "x");
    }
    await mkdir(join(directory, folder));
    await writeFile(join(outside, newStorageKey()), "x");
    // A junction on Windows, which needs no special right.
    await symlink(outside, join(directory, linked), "junction");

    const storage = localStorage(directory);
    const files = await listed(storage);
    expect(files.map((file) => file.key).sort()).toEqual([whole, half].sort());
    expect(files.find((file) => file.key === whole)?.modifiedAt).toEqual(time);

    // What an interrupted write left goes by its key.
    await storage.delete(half);
    expect((await listed(storage)).map((file) => file.key)).toEqual([whole]);
    expect(await readdir(outside)).toHaveLength(1);
  });
});
