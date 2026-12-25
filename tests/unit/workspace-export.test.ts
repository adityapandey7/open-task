// E11 S91: what an export of the workspace holds. Completeness (every tenant
// model is exported or left out on purpose), isolation of the member rows,
// what is never written, and the zip writer.
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { Prisma } from "../../src/generated/prisma/client";
import { EXPORT_READERS } from "../../src/server/data";
import { MODEL_SCOPES } from "../../src/server/data/models";
import { MAX_ENTRIES, zipStream, ZipLimitError } from "../../src/server/export/zip";
import {
  EXPORT_LEFT_OUT,
  EXPORT_TABLES,
  cellOf,
  containsText,
  exportColumns,
  exportZipName,
  filePath,
  lineOf,
  readPayload,
  readmeText,
  referenceOf,
  shapeRow,
  sizeText,
} from "../../src/lib/workspace-export";

const tenantModels = Object.entries(MODEL_SCOPES)
  .filter(([, scope]) => scope.kind === "tenant")
  .map(([model]) => model);

describe("what the export holds", () => {
  it("covers every tenant model: exported, or left out with a reason", () => {
    const exported = EXPORT_TABLES.map((t) => t.model as string);
    const leftOut = Object.keys(EXPORT_LEFT_OUT);
    const unclassified = tenantModels.filter(
      (model) => !exported.includes(model) && !leftOut.includes(model),
    );
    expect(unclassified).toEqual([]);
    expect(exported.filter((model) => leftOut.includes(model))).toEqual([]);
    // Nothing that is not a tenant model (another workspace's or global data).
    expect([...exported, ...leftOut].filter((model) => !tenantModels.includes(model))).toEqual([]);
    for (const reason of Object.values(EXPORT_LEFT_OUT)) expect(reason.length).toBeGreaterThan(10);
  });

  it("reads each exported table, once, under a file name of its own", () => {
    expect(Object.keys(EXPORT_READERS).sort()).toEqual(
      EXPORT_TABLES.map((t) => t.model as string).sort(),
    );
    const files = EXPORT_TABLES.map((t) => t.file);
    expect(new Set(files).size).toBe(files.length);
    for (const file of files) expect(file).toMatch(/^[a-z-]+$/);
    for (const { model } of EXPORT_TABLES) {
      const columns = (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
        `${model}ScalarFieldEnum`
      ];
      expect(columns, model).toBeDefined();
    }
  });

  it("never writes a secret column", () => {
    const columns = (model: (typeof EXPORT_TABLES)[number]["model"]) =>
      exportColumns(
        model,
        Object.values(
          (Prisma as unknown as Record<string, Record<string, string>>)[`${model}ScalarFieldEnum`],
        ),
      );
    expect(columns("Invitation")).not.toContain("tokenHash");
    expect(columns("Invitation")).toContain("email");
    expect(columns("Deliverable")).not.toContain("storageKey");
    expect(columns("Deliverable")).toContain("exportPath");
    expect(columns("Membership")).toEqual(expect.arrayContaining(["name", "email", "phone"]));
    for (const table of EXPORT_TABLES) {
      for (const column of columns(table.model)) {
        expect(column, `${table.model}.${column}`).not.toMatch(/hash|secret|password/i);
      }
    }
  });
});

describe("shapeRow", () => {
  const member = (id: string, phone: string) => ({
    id,
    workspaceId: "w",
    userId: `u-${id}`,
    role: "MEMBER",
    user: { name: `Name ${id}`, email: `${id}@example.test`, phone },
  });

  it("puts a phone number only on the row of the Admin who asked", () => {
    const rows = [member("m1", "+911111111111"), member("m2", "+922222222222")].map((row) =>
      shapeRow("Membership", row, { requesterId: "m1" }),
    );
    expect(rows.map((r) => [r.name, r.email, r.phone])).toEqual([
      ["Name m1", "m1@example.test", "+911111111111"],
      ["Name m2", "m2@example.test", null],
    ]);
    expect(JSON.stringify(rows)).not.toContain("+922222222222");
    expect(rows[0]).not.toHaveProperty("user");
  });

  it("drops the link hash of an invitation and the storage key of a file", () => {
    expect(
      shapeRow("Invitation", { id: "i", email: "a@b.test", tokenHash: "secret" }, { requesterId: "m" }),
    ).toEqual({ id: "i", email: "a@b.test" });
    const file = shapeRow(
      "Deliverable",
      { id: "d1", kind: "FILE", fileName: "plan v2.pdf", storageKey: "abc" },
      { requesterId: "m" },
    );
    expect(file).not.toHaveProperty("storageKey");
    expect(file.exportPath).toBe("files/d1-plan v2.pdf");
    expect(
      shapeRow("Deliverable", { id: "d2", kind: "LINK", url: "https://x.test", storageKey: null }, { requesterId: "m" })
        .exportPath,
    ).toBeNull();
  });

  it("writes cells as text, dates as ISO and a formula as text", () => {
    expect(cellOf(null)).toBe("");
    expect(cellOf(new Date("2026-12-21T10:00:00Z"))).toBe("2026-12-21T10:00:00.000Z");
    expect(cellOf(["a", "b"])).toBe('["a","b"]');
    expect(cellOf(7)).toBe(7);
    expect(lineOf(["a", "b"], { a: true, b: undefined })).toEqual(["true", ""]);
  });
});

describe("names and words", () => {
  it("keeps a file name inside the files folder", () => {
    expect(filePath("d", "../../etc/passwd")).toBe("files/d-__.._etc_passwd");
    expect(filePath("d", "..\\x.txt")).toBe("files/d-__x.txt");
    expect(filePath("d", "../../etc/passwd").slice("files/".length)).not.toContain("/");
    expect(filePath("d", null)).toBe("files/d-file");
    expect(filePath("d", "a".repeat(300)).length).toBeLessThan(150);
  });

  it("names the zip after the workspace and the day", () => {
    // Half an hour after midnight in India, still the day before in UTC.
    const day = new Date("2026-12-20T19:00:00Z");
    expect(exportZipName("Brightside Studio", day)).toBe("brightside-studio-export-2026-12-21.zip");
    expect(exportZipName("Café Ñandú & Co.", day)).toBe("cafe-nandu-co-export-2026-12-21.zip");
    expect(exportZipName("???", day)).toBe("workspace-export-2026-12-21.zip");
  });

  it("words sizes, counts and the reference", () => {
    expect(sizeText(0)).toBe("0 B");
    expect(sizeText(48_600_000)).toBe("48.6 MB");
    expect(sizeText(812_000)).toBe("812 KB");
    expect(containsText(14, 6412, 384)).toBe("14 spreadsheets, 6,412 records, 384 files");
    expect(containsText(1, 1, 1)).toBe("1 spreadsheet, 1 record, 1 file");
    expect(referenceOf("3f9a1c22-0000-4000-8000-000000000000")).toBe("EXP-3F9A");
  });

  it("reads only a job payload of ours", () => {
    expect(readPayload({ exportId: "e" })).toEqual({ exportId: "e" });
    expect(readPayload({})).toBeNull();
    expect(readPayload(null)).toBeNull();
    expect(readPayload({ exportId: 3 })).toBeNull();
  });

  it("explains every file in the README, and the phone number rule", () => {
    const text = readmeText({
      workspaceName: "Brightside Studio",
      exportedAt: new Date("2026-12-21T10:42:00Z"),
      requestedBy: "Anita Rao",
      tables: EXPORT_TABLES.map((t) => ({ file: t.file, label: t.label, count: 3 })),
      fileCount: 2,
    });
    for (const table of EXPORT_TABLES) expect(text).toContain(`csv/${table.file}.csv`);
    // A file for machines: its times stay in UTC and it says so (S136).
    expect(text).toContain("Made on 21 Dec 2026, 10:42 UTC for Anita Rao.");
    expect(text).toContain("Times are in UTC (ISO 8601).");
    expect(text).toContain("Phone numbers are included only for the Admin who asked");
    expect(text).toContain("Nothing from any other workspace");
  });
});

// ---- The zip writer ----

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Reads the central directory, as an unzip tool does. */
function readZip(zip: Uint8Array) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: { name: string; data: Uint8Array; crc: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = text(zip.subarray(at + 46, at + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    entries.push({ name, data: zip.subarray(start, start + size), crc });
    at += 46 + nameLength;
  }
  return entries;
}

describe("zipStream", () => {
  const modified = new Date("2026-12-21T10:00:00Z");
  /** A source that says when it is opened and closed. */
  function watched(log: string[], name: string, chunks: number, fail?: Error) {
    async function* data() {
      log.push(`open ${name}`);
      try {
        for (let i = 0; i < chunks; i += 1) yield new Uint8Array(1000).fill(i);
        if (fail) throw fail;
      } finally {
        log.push(`close ${name}`);
      }
    }
    return { name, data: data(), modified };
  }

  it("opens one source at a time", async () => {
    const log: string[] = [];
    await collect(zipStream([watched(log, "a", 3), watched(log, "b", 3)]));
    expect(log).toEqual(["open a", "close a", "open b", "close b"]);
  });

  it("passes on the error of a source, and closes everything", async () => {
    const log: string[] = [];
    function* entries() {
      try {
        yield watched(log, "a", 2, new Error("The disk is gone."));
        yield watched(log, "b", 2);
      } finally {
        log.push("end of entries");
      }
    }
    await expect(collect(zipStream(entries()))).rejects.toThrow("The disk is gone.");
    expect(log).toEqual(["open a", "close a", "end of entries"]);
  });

  it("closes the source it was reading when the writer gives up", async () => {
    const log: string[] = [];
    async function* entries() {
      try {
        yield watched(log, "a", 1_000);
      } finally {
        log.push("end of entries");
      }
    }
    let read = 0;
    for await (const chunk of zipStream(entries())) {
      read += chunk.length;
      if (read > 5_000) break;
    }
    // Both are closed by now, in either order.
    expect(log).toHaveLength(3);
    expect(log).toEqual(expect.arrayContaining(["open a", "close a", "end of entries"]));
  });

  it("writes entries that a reader finds again, byte for byte", async () => {
    const big = new Uint8Array(200_000).map((_, i) => i % 251);
    async function* chunks() {
      yield big.subarray(0, 70_000);
      yield big.subarray(70_000);
    }
    const zip = await collect(
      zipStream([
        { name: "README.txt", data: [new TextEncoder().encode("héllo")], modified },
        { name: "files/d1-größe.bin", data: chunks(), modified },
        { name: "csv/empty.csv", data: [], modified },
      ]),
    );
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["README.txt", "files/d1-größe.bin", "csv/empty.csv"]);
    expect(text(entries[0].data)).toBe("héllo");
    expect(Buffer.from(entries[1].data).equals(Buffer.from(big))).toBe(true);
    expect(entries[1].crc).toBe(crc32(big));
    expect(entries[2].data.length).toBe(0);
  });

  it("refuses more entries than the end of the zip can count", async () => {
    // The real limit is checked by its value: writing that many entries takes
    // most of a test's time limit.
    expect(MAX_ENTRIES).toBe(0xffff);
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `e${i}`, data: [], modified: new Date() }));
    expect(readZip(await collect(zipStream(many(3), 3)))).toHaveLength(3);
    await expect(collect(zipStream(many(4), 3))).rejects.toThrow(ZipLimitError);
  });
});
