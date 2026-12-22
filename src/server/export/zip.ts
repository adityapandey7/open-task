// A streaming, store-only zip writer (E11 S91, decision D2). No maintained zip
// library is installed in this build, and a store-only zip is a small format:
// each entry is a local header, its bytes, and a data descriptor (so nothing has
// to be known before it is written), then a central directory at the end. No
// compression, no 64-bit extension: an archive past 4 GB or 65,535 entries is
// refused with ZipLimitError and the export says so.
//
// Names are UTF-8 (flag bit 11). The bytes of an entry are never held whole.

const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
// Bit 3: sizes and CRC follow the data. Bit 11: the name is UTF-8.
const FLAGS = 0x0808;
const VERSION = 20;
const LIMIT = 0xffffffff;

export class ZipLimitError extends Error {
  constructor() {
    super("The zip would be larger than a store-only zip can hold.");
    this.name = "ZipLimitError";
  }
}

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** The running CRC-32 of the bytes so far (start from 0). */
export function crc32(chunk: Uint8Array, previous = 0): number {
  let c = ~previous >>> 0;
  for (let i = 0; i < chunk.length; i += 1) c = TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

export interface ZipEntry {
  /** A relative path with forward slashes. */
  name: string;
  data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
  modified: Date;
}

const encoder = new TextEncoder();

function dosTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
}

function header(size: number) {
  const bytes = new Uint8Array(size);
  return { bytes, view: new DataView(bytes.buffer) };
}

/** The bytes of a zip holding the entries, one entry at a time. */
export async function* zipStream(
  entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>,
): AsyncGenerator<Uint8Array> {
  const central: Uint8Array[] = [];
  let offset = 0;
  for await (const entry of entries) {
    const name = encoder.encode(entry.name);
    const { time, day } = dosTime(entry.modified);
    const start = offset;
    if (start > LIMIT || central.length >= 0xffff) throw new ZipLimitError();

    const local = header(30 + name.length);
    local.view.setUint32(0, LOCAL, true);
    local.view.setUint16(4, VERSION, true);
    local.view.setUint16(6, FLAGS, true);
    local.view.setUint16(8, 0, true); // stored
    local.view.setUint16(10, time, true);
    local.view.setUint16(12, day, true);
    // CRC and both sizes are 0 here: the data descriptor has them.
    local.view.setUint16(26, name.length, true);
    local.bytes.set(name, 30);
    yield local.bytes;
    offset += local.bytes.length;

    let crc = 0;
    let size = 0;
    for await (const chunk of entry.data) {
      if (chunk.length === 0) continue;
      crc = crc32(chunk, crc);
      size += chunk.length;
      offset += chunk.length;
      if (offset > LIMIT) throw new ZipLimitError();
      yield chunk;
    }

    const after = header(16);
    after.view.setUint32(0, DESCRIPTOR, true);
    after.view.setUint32(4, crc, true);
    after.view.setUint32(8, size, true);
    after.view.setUint32(12, size, true);
    yield after.bytes;
    offset += 16;

    const record = header(46 + name.length);
    record.view.setUint32(0, CENTRAL, true);
    record.view.setUint16(4, VERSION, true);
    record.view.setUint16(6, VERSION, true);
    record.view.setUint16(8, FLAGS, true);
    record.view.setUint16(10, 0, true);
    record.view.setUint16(12, time, true);
    record.view.setUint16(14, day, true);
    record.view.setUint32(16, crc, true);
    record.view.setUint32(20, size, true);
    record.view.setUint32(24, size, true);
    record.view.setUint16(28, name.length, true);
    record.view.setUint32(42, start, true);
    record.bytes.set(name, 46);
    central.push(record.bytes);
  }

  const directoryStart = offset;
  let directorySize = 0;
  for (const record of central) {
    yield record;
    directorySize += record.length;
  }
  offset += directorySize;
  if (offset > LIMIT) throw new ZipLimitError();
  const end = header(22);
  end.view.setUint32(0, END, true);
  end.view.setUint16(8, central.length, true);
  end.view.setUint16(10, central.length, true);
  end.view.setUint32(12, directorySize, true);
  end.view.setUint32(16, directoryStart, true);
  yield end.bytes;
}
