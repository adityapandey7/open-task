// Where uploaded files are kept. Another provider (S94) implements this.
import type { Readable } from "node:stream";

export interface FileStorage {
  /**
   * Keeps the whole of `content` under `key`, or nothing: if `content` throws,
   * so does this, and no partial file is left.
   */
  write(key: string, content: AsyncIterable<Uint8Array>): Promise<void>;
  /** Rejects if there is no such file. */
  read(key: string): Promise<{ size: number; content: Readable }>;
  /** Succeeds if there is nothing to delete. */
  delete(key: string): Promise<void>;
}
