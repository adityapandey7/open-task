import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { codedError } from "../log";
import { localStorage } from "./local";
import type { FileStorage } from "./provider";

export type { FileStorage };
export { localStorage };

/** Random, and never taken from anything the uploader sent. */
export const newStorageKey = () => randomBytes(16).toString("hex");

/** The configured provider. Only "local" exists so far. */
export function defaultStorage(): FileStorage {
  const provider = process.env.FILE_STORAGE || "local";
  if (provider !== "local") {
    throw codedError("FILE_STORAGE_UNKNOWN", "Unknown FILE_STORAGE provider.");
  }
  return localStorage(
    resolve(
      /*turbopackIgnore: true*/ process.cwd(),
      process.env.FILE_STORAGE_DIR || ".storage",
    ),
  );
}
