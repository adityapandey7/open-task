// Whether a file's content is what its extension says, looked at as it streams
// past. This is not malware scanning: it only tells the kind of file.
import type { FileExtension } from "../../lib/deliverable";

const starts = (head: Buffer, bytes: string, at = 0) =>
  head.subarray(at, at + bytes.length).toString("latin1") === bytes;

// The legacy Office container. Word, Excel and PowerPoint cannot be told apart
// by it.
const OLE = "\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1";
const ZIP = "PK\x03\x04";

// The same box starts these, but they are not MP4 video.
const NOT_MP4 = ["avif", "avis", "heic", "heix", "mif1", "msf1", "qt  "];

/** What the first bytes must be. */
const SIGNATURES: Partial<Record<FileExtension, (head: Buffer) => boolean>> = {
  pdf: (head) => starts(head, "%PDF-"),
  png: (head) => starts(head, "\x89PNG\r\n\x1a\n"),
  jpg: (head) => starts(head, "\xff\xd8\xff"),
  jpeg: (head) => starts(head, "\xff\xd8\xff"),
  gif: (head) => starts(head, "GIF87a") || starts(head, "GIF89a"),
  webp: (head) => starts(head, "RIFF") && starts(head, "WEBP", 8),
  mp4: (head) =>
    starts(head, "ftyp", 4) &&
    !NOT_MP4.includes(head.subarray(8, 12).toString("latin1")),
  doc: (head) => starts(head, OLE),
  xls: (head) => starts(head, OLE),
  ppt: (head) => starts(head, OLE),
  docx: (head) => starts(head, ZIP),
  xlsx: (head) => starts(head, ZIP),
  pptx: (head) => starts(head, ZIP),
};

/** Entry names a ZIP must hold to be that kind of Office file. */
const ENTRIES: Partial<Record<FileExtension, string[]>> = {
  docx: ["[Content_Types].xml", "word/document.xml"],
  xlsx: ["[Content_Types].xml", "xl/workbook."],
  pptx: ["[Content_Types].xml", "ppt/presentation.xml"],
};

const HEAD_BYTES = 16;

// Control bytes that no text or CSV file holds. Bytes above 127 are left alone:
// spreadsheets often write CSV in a single-byte code page.
const binary = (chunk: Buffer) =>
  chunk.some((byte) => byte < 32 && ![9, 10, 12, 13].includes(byte));

export interface Inspector {
  /** False as soon as the content cannot be of this type. */
  push(chunk: Uint8Array): boolean;
  /** Whether the whole of it was. */
  end(): boolean;
}

export function inspector(extension: FileExtension): Inspector {
  const signature = SIGNATURES[extension];
  const wanted = new Set(ENTRIES[extension] ?? []);
  let head = Buffer.alloc(0);
  // The end of the last chunk, so that a name split in two is still found.
  let carry = Buffer.alloc(0);
  let size = 0;
  let ok = true;
  return {
    push(chunk) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (!signature) {
        ok &&= !binary(bytes);
        return ok;
      }
      if (head.length < HEAD_BYTES) {
        head = Buffer.concat([head, bytes.subarray(0, HEAD_BYTES)]).subarray(
          0,
          HEAD_BYTES,
        );
        if (head.length === HEAD_BYTES) ok &&= signature(head);
      }
      if (wanted.size > 0) {
        const joined = Buffer.concat([carry, bytes]);
        for (const name of wanted) {
          if (joined.includes(name)) wanted.delete(name);
        }
        carry = Buffer.from(joined.subarray(-64));
      }
      return ok;
    },
    end() {
      // A file shorter than the head has not been checked yet.
      if (signature && head.length < HEAD_BYTES) ok &&= signature(head);
      return ok && size > 0 && wanted.size === 0;
    },
  };
}
