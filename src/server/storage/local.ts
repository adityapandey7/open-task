// Files on this machine's disk, one per key, in one flat directory.
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { FileStorage } from "./provider";

// What newStorageKey makes. Anything else could name a path elsewhere.
const KEY = /^[a-f0-9]{32}$/;

export function localStorage(directory: string): FileStorage {
  const path = (key: string) => {
    if (!KEY.test(key)) throw new Error("Not a storage key.");
    return join(/*turbopackIgnore: true*/ directory, key);
  };
  return {
    async write(key, content) {
      const final = path(key);
      const partial = `${final}.part`;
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
      await rm(path(key), { force: true });
    },
  };
}
