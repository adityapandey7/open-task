// The zips of the workspace export and the access copy (E11 S91, S93), written by
// client-zip (S137): streamed one entry at a time and not compressed. This file
// adds what the library leaves to its caller: a limit on the number of entries,
// and closing the sources when the writing stops early.
import { makeZip } from "client-zip";

/**
 * More entries need the 64-bit form of the directory, which client-zip writes
 * for large archives only: it would store a wrong count without a word.
 */
export const MAX_ENTRIES = 0xffff;

export class ZipLimitError extends Error {
  constructor() {
    super("The zip would have more entries than it can count.");
    this.name = "ZipLimitError";
  }
}

export interface ZipEntry {
  /** A relative path with forward slashes. */
  name: string;
  data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  modified: Date;
}

async function* bytes(data: ZipEntry["data"]): AsyncGenerator<Uint8Array> {
  yield* data;
}

/** The bytes of a zip holding the entries, never a whole entry at a time. `maxEntries` is for tests. */
export async function* zipStream(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
  maxEntries = MAX_ENTRIES,
): AsyncGenerator<Uint8Array> {
  let reading: AsyncGenerator<Uint8Array> | undefined;
  async function* inputs() {
    let count = 0;
    for await (const { name, data, modified } of entries) {
      count += 1;
      if (count > maxEntries) throw new ZipLimitError();
      reading = bytes(data);
      yield { name, input: reading, lastModified: modified };
    }
  }
  const files = inputs();
  const zip = makeZip(files).getReader();
  try {
    for (;;) {
      const { done, value } = await zip.read();
      if (done) return;
      yield value;
    }
  } finally {
    // After an error, or when the writer gave up. client-zip answers a cancel
    // with an empty error, and leaves the file it was reading open.
    await zip.cancel().catch(() => {});
    await reading?.return(undefined);
    await files.return(undefined);
  }
}
