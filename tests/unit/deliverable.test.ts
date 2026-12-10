// S21 and S22: link and file rules, the local storage provider and headers.
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachment } from "../../src/lib/content-disposition";
import {
  checkLink,
  cleanFileName,
  extensionOf,
  FILE_NAME_MAX,
  fileProblem,
  MAX_FILE_BYTES,
  sizeLabel,
  TYPE_NOT_ALLOWED,
  type FileExtension,
} from "../../src/lib/deliverable";
import { can } from "../../src/server/policy/permissions";
import { localStorage, newStorageKey } from "../../src/server/storage";
import { inspector } from "../../src/server/storage/file-type";

describe("links", () => {
  it.each([
    ["https://www.figma.com/file/8Qk2/banners", undefined],
    ["  HTTP://Example.com/a?b=1#c ", "http://example.com/a?b=1#c"],
    ["https://example.com/a@b", undefined],
    ["http://localhost:8080/x", undefined],
  ])("accepts %j", (input, url) => {
    expect(checkLink(input)).toEqual({ status: "ok", url: url ?? input });
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript://example.com/%0Aalert(1)",
    "data:text/html,<p>x</p>",
    "file:///etc/passwd",
    "ftp://example.com/a",
    "//example.com",
    "example.com",
    "https:example.com",
    "https://",
    "https:///path",
    "https://user@example.com",
    "https://user:pass@example.com",
    "https://@example.com",
    "https://good.com\\@evil.com",
    "https://exa mple.com",
    "https://example.com/\u0000",
    "https://example.com/\nx",
    `https://example.com/${"a".repeat(2000)}`,
    "",
    7,
    null,
  ])("rejects %j", (input) => {
    expect(checkLink(input).status).toBe("invalid");
  });
});

describe("link tricks", () => {
  it.each([
    "java\tscript:alert(1)",
    "\u0000https://example.com",
    "vbscript:msgbox(1)",
    "blob:https://example.com/x",
    "https:/\\evil.example",
    "https://good.example%40evil.example",
    "https://good.example＠evil.example",
    "https://exam ple.com",
    "https://example.com/a b",
    "https://example.com/\u007f",
    "https://example.com/\ud800",
    "https://%00.example",
  ])("rejects %j", (input) => {
    expect(checkLink(input).status).toBe("invalid");
  });

  // What is kept, and so shown, is where the browser would really go.
  it.each([
    ["https://exаmple.com/", "https://xn--exmple-4nf.com/"],
    ["https://exam​ple.com/", "https://example.com/"],
    ["https://example.com/‮cod", "https://example.com/%E2%80%AEcod"],
    ['https://example.com/"><b>', "https://example.com/%22%3E%3Cb%3E"],
  ])("stores %j as %j", (input, url) => {
    expect(checkLink(input)).toEqual({ status: "ok", url });
  });
});

describe("file names", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd.txt", "passwd.txt"],
    ["C:\\temp\\a.png", "a.png"],
    ["दीवाली बैनर.pdf", "दीवाली बैनर.pdf"],
    ["a\u202Egpj.exe", "agpj.exe"],
    ["line\r\nbreak.txt", "linebreak.txt"],
    ["page.html. ", "page.html"],
    ["..", null],
    ["", null],
    ["folder/", null],
  ])("cleans %j to %j", (input, clean) => {
    expect(cleanFileName(input)).toBe(clean);
  });

  it("shortens a long name and keeps its type", () => {
    const name = cleanFileName(`${"é".repeat(400)}.pdf`)!;
    expect([...name]).toHaveLength(FILE_NAME_MAX);
    expect(name.endsWith(".pdf")).toBe(true);
  });

  it.each(["a.zip", "a.svg", "a.html", "a.htm", "a.exe", "a.docm", "pdf", "a"])(
    "does not allow %s",
    (name) => {
      expect(fileProblem(name, 10)).toBe(TYPE_NOT_ALLOWED);
    },
  );

  it("limits the size to 25 MB and refuses an empty file", () => {
    expect(fileProblem("a.pdf", MAX_FILE_BYTES)).toBeNull();
    expect(fileProblem("a.pdf", MAX_FILE_BYTES + 1)).toBe(
      "That file is 25.1 MB. The limit is 25 MB. Add a link instead.",
    );
    expect(fileProblem("a.pdf", 0)).toBe(TYPE_NOT_ALLOWED);
    expect(extensionOf("A.PDF")).toBe("pdf");
    expect(extensionOf("a.toString")).toBeNull();
    expect(sizeLabel(4.2 * 1024 * 1024 - 10)).toBe("4.2 MB");
    expect(sizeLabel(1)).toBe("1 byte");
  });
});

describe("content signatures", () => {
  const bytes = (text: string) => Buffer.from(text, "latin1");
  const passes = (type: FileExtension, ...chunks: Buffer[]) => {
    const look = inspector(type);
    return chunks.every((chunk) => look.push(chunk)) && look.end();
  };
  const pad = "0".repeat(32);

  it.each<[FileExtension, string]>([
    ["pdf", `%PDF-1.7${pad}`],
    ["png", `\x89PNG\r\n\x1a\n${pad}`],
    ["jpg", `\xff\xd8\xff\xe0${pad}`],
    ["gif", `GIF89a${pad}`],
    ["webp", `RIFF0000WEBP${pad}`],
    ["mp4", `\0\0\0\x18ftypisom${pad}`],
    ["xls", `\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1${pad}`],
    ["csv", "a,b\r\n1,caf\xe9\r\n"],
    ["txt", "hi"],
  ])("accepts %s content, even a byte at a time", (type, content) => {
    expect(passes(type, bytes(content))).toBe(true);
    expect(passes(type, ...[...content].map(bytes))).toBe(true);
  });

  it.each<[FileExtension, string]>([
    ["pdf", "<html><script>alert(1)</script></html>"],
    ["pdf", "%PD"],
    ["png", `%PDF-1.7${pad}`],
    ["mp4", `\0\0\0\x18ftypheic${pad}`],
    ["txt", "MZ\x90\0\x03\0\0\0"],
    ["csv", ""],
    // A ZIP that is not an Office file.
    ["docx", `PK\x03\x04${pad}evil.exe`],
    ["xlsx", `PK\x03\x04${pad}[Content_Types].xml word/document.xml`],
  ])("rejects %s content that is something else (%j)", (type, content) => {
    expect(passes(type, bytes(content))).toBe(false);
  });

  it("finds Office entry names split across chunks", () => {
    expect(
      passes(
        "docx",
        bytes(`PK\x03\x04${pad}[Content_`),
        bytes("Types].xml..word/docu"),
        bytes("ment.xml"),
      ),
    ).toBe(true);
  });
});

describe("download header", () => {
  it("is always an attachment, and no name can break out of it", () => {
    const header = attachment('a"b\\c;\r\nX: y (é).pdf');
    expect(header).toBe(
      "attachment; filename=\"a_b_c;__X: y (_).pdf\"; " +
        "filename*=UTF-8''a%22b%5Cc%3B%0D%0AX%3A%20y%20%28%C3%A9%29.pdf",
    );
    expect(() => new Headers({ "content-disposition": header })).not.toThrow();
    expect(attachment("it's 100%*.txt")).toContain(
      "filename*=UTF-8''it%27s%20100%25%2A.txt",
    );
    expect(() => attachment("\ud800.txt")).not.toThrow();
  });
});

describe("local storage", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "opentask-unit-"));
  });
  afterAll(() => rm(directory, { recursive: true, force: true }));

  async function* content(...parts: string[]) {
    for (const part of parts) yield Buffer.from(part);
  }

  it("writes, reads and deletes under server-made keys", async () => {
    const storage = localStorage(join(directory, "files"));
    const key = newStorageKey();
    expect(key).toMatch(/^[a-f0-9]{32}$/);
    expect(newStorageKey()).not.toBe(key);
    await storage.write(key, content("hello ", "world"));
    const file = await storage.read(key);
    expect(file.size).toBe(11);
    expect(Buffer.concat(await file.content.toArray()).toString()).toBe(
      "hello world",
    );
    await storage.delete(key);
    await storage.delete(key);
    await expect(storage.read(key)).rejects.toThrow();
  });

  it("leaves nothing behind when the content fails", async () => {
    const target = join(directory, "failed");
    async function* broken() {
      yield Buffer.from("half");
      throw new Error("gone");
    }
    await expect(
      localStorage(target).write(newStorageKey(), broken()),
    ).rejects.toThrow("gone");
    expect(await readdir(target)).toEqual([]);
  });

  it.each(["../x", "..\\x", "/etc/passwd", "a/b", "", "A".repeat(32)])(
    "refuses the key %j",
    async (key) => {
      const storage = localStorage(directory);
      await expect(storage.write(key, content("x"))).rejects.toThrow("key");
      await expect(storage.read(key)).rejects.toThrow("key");
      await expect(storage.delete(key)).rejects.toThrow("key");
    },
  );
});

describe("who may change a deliverable", () => {
  it("is an owner, their Admin or assigned Manager, never a watcher", () => {
    const edit = "task.editDeliverable";
    expect(can({ role: "GUEST" }, edit, { isTaskOwner: true })).toBe(true);
    expect(can({ role: "MEMBER" }, edit, { isWatcher: true })).toBe(false);
    expect(can({ role: "MANAGER" }, edit, { isTaskOwner: true })).toBe(false);
    expect(can({ role: "CLIENT" }, edit, { isTaskOwner: true })).toBe(false);
  });
});
