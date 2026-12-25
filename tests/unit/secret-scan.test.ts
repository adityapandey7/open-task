// E11 S94: no secret is committed. Looks at every file git tracks for keys in the
// known formats of providers, for settings files, and for a filled-in secret in
// the files that show how settings look.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

/** Formats that are only ever a real key. */
const KEY_FORMATS: Record<string, RegExp> = {
  "private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "AWS access key": /\bAKIA[0-9A-Z]{16}\b/,
  "GitHub token": /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})/,
  "Slack token": /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  "Stripe live key": /\b[sr]k_live_[A-Za-z0-9]{16,}/,
  "Google API key": /\bAIza[0-9A-Za-z_-]{35}/,
  "Anthropic key": /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  "SendGrid key": /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
};

/** A secret with a value: SOMETHING_SECRET="abc". `${NAME}` is a reference. */
const FILLED_IN = /^\s*-?\s*([A-Z_]*(?:SECRET|PASSWORD|TOKEN|API_KEY))\s*[:=]\s*["']?(?!\$)[^\s"'#]+/gm;
const SETTINGS_FILE = /(^|\/)(\.env\.example|[\w.-]*compose[\w.-]*\.ya?ml|Dockerfile|Caddyfile)$/;

const keysIn = (text: string) =>
  Object.entries(KEY_FORMATS)
    .filter(([, format]) => format.test(text))
    .map(([name]) => name);
const filledIn = (text: string) => [...text.matchAll(FILLED_IN)].map(([, name]) => name);

const BINARY = /\.(png|jpe?g|gif|webp|ico|pdf|xlsx|zip|woff2?)$/i;
// Also files not committed yet, so that the scan speaks before the commit.
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
)
  .split("\0")
  .filter(Boolean);

const read = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    // Deleted here but not yet in a commit.
    return "";
  }
};

describe("secrets in the repository", () => {
  it("has no key of a known provider in any file", async () => {
    expect(files.length).toBeGreaterThan(500);
    // Several files at a time: one by one this is most of the test's time limit.
    const texts = files.filter((file) => !BINARY.test(file));
    const found: string[] = [];
    let next = 0;
    let scanned = 0;
    const scan = async () => {
      while (next < texts.length) {
        const file = texts[next++];
        const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
          // Deleted here but not yet in a commit. Anything else must not pass as clean.
          if (error.code === "ENOENT") return "";
          throw error;
        });
        found.push(...keysIn(text).map((name) => `${file}: ${name}`));
        scanned += 1;
      }
    };
    await Promise.all(Array.from({ length: 32 }, scan));
    expect(scanned).toBe(texts.length);
    expect(found.sort()).toEqual([]);
  });

  it("has no settings file but the example", () => {
    const settings = files.filter((file) => /(^|\/)\.env/.test(file));
    expect(settings).toEqual([".env.example"]);
  });

  it("has no filled-in secret where settings are shown", () => {
    const shown = files.filter((file) => SETTINGS_FILE.test(file));
    expect(shown).toEqual(
      expect.arrayContaining([".env.example", "Dockerfile", "deploy/compose.yml", "docker-compose.yml"]),
    );
    const found = shown.flatMap((file) => filledIn(read(file)).map((name) => `${file}: ${name}`));
    // The password of the local database, which only this computer can reach.
    expect(found).toEqual(["docker-compose.yml: POSTGRES_PASSWORD"]);
  });

  it("would find them", () => {
    // Put together here so that this file does not match itself.
    expect(keysIn(`key = ${"AKIA"}${"A1".repeat(8)}`)).toEqual(["AWS access key"]);
    expect(keysIn(`-----BEGIN ${"RSA PRIVATE"} KEY-----`)).toEqual(["private key"]);
    expect(filledIn('AUTH_SECRET="abc"\nCRON_SECRET=""\n  DB_PASSWORD: ${DB_PASSWORD}\n')).toEqual([
      "AUTH_SECRET",
    ]);
  });
});
