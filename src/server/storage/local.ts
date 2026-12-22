// Files on this machine's disk, one per key, in one flat directory.
import { lstat, mkdir, open, opendir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { FileStorage } from "./provider";

// What newStorageKey makes. Anything else could name a path elsewhere.
const KEY = /^[a-f0-9]{32}$/;
/** On the name of a file that is still being written. */
const PARTIAL = ".part";

/** For a folder not made yet, or a file deleted since it was listed. */
function noneIfMissing(error: NodeJS.ErrnoException): null {
  if (error.code === "ENOENT") return null;
  throw error;
}

export function localStorage(directory: string): FileStorage {
  const path = (key: string) => {
    if (!KEY.test(key)) throw new Error("Not a storage key.");
    return join(/*turbopackIgnore: true*/ directory, key);
  };
  return {
    async write(key, content) {
      const final = path(key);
      const partial = `${final}${PARTIAL}`;
      await mkdir(/*turbopackIgnore: true*/ directory, { recursive: true });
      const handle = await open(/*turbopackIgnore: true*/ partial, "wx");
      try {
        try {
          for await (const chunk of content) await handle.writeFile(chunk);
        } finally {
          await handle.close();
        }
        await rename(partial, final);
      } catch (error) {
        await rm(partial, { force: true });
        throw error;
      }
    },
    async read(key) {
      const handle = await open(/*turbopackIgnore: true*/ path(key), "r");
      try {
        const { size } = await handle.stat();
        // The stream closes the handle when it ends or is destroyed.
        return { size, content: handle.createReadStream() };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },
    async delete(key) {
      const final = path(key);
      await rm(final, { force: true });
      await rm(`${final}${PARTIAL}`, { force: true });
    },
    async *list() {
      const entries = await opendir(/*turbopackIgnore: true*/ directory).catch(noneIfMissing);
      if (!entries) return;
      for await (const entry of entries) {
        const key = entry.name.endsWith(PARTIAL)
          ? entry.name.slice(0, -PARTIAL.length)
          : entry.name;
        // Only what write() makes: not a folder, a link or somebody else's file.
        if (!entry.isFile() || !KEY.test(key)) continue;
        const found = await lstat(
          join(/*turbopackIgnore: true*/ directory, entry.name),
        ).catch(noneIfMissing);
        if (found) yield { key, modifiedAt: found.mtime };
      }
    },
  };
}
