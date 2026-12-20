// Reads the entries of a ZIP (an .xlsx) as text, for tests that look inside a
// workbook that the app wrote. Uses the central directory; stored and deflated
// entries only, which is all the writer makes.
import { inflateRawSync } from "node:zlib";

export function unzipText(zip: Buffer): Record<string, string> {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("Not a ZIP: no end of central directory.");
  const entries = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files: Record<string, string> = {};
  for (let i = 0; i < entries; i += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("Bad central entry.");
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataAt, dataAt + size);
    files[name] = (method === 0 ? raw : inflateRawSync(raw)).toString("utf8");
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}
