// E11 S90: finds every entry point that exists in src/, so that the registry
// (tests/support/access-registry.ts) can be compared with what is really there.
// Pure file reading: no database, no Next.js.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(__dirname, "..", "..");
const src = join(root, "src");
const app = join(src, "app");

const slash = (path: string) => path.split("\\").join("/");

// Each folder is listed and each file read once: every check goes over src again,
// and the sources do not change while the tests run.
const listings = new Map<string, string[]>();
const texts = new Map<string, string>();

/** Every file under `dir`, as a path relative to it, with forward slashes. */
export function filesUnder(dir: string): string[] {
  let found = listings.get(dir);
  if (!found) {
    found = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => slash(relative(dir, join(entry.parentPath, entry.name))));
    listings.set(dir, found);
  }
  return [...found];
}

function read(path: string): string {
  let text = texts.get(path);
  if (text === undefined) {
    text = readFileSync(path, "utf8");
    texts.set(path, text);
  }
  return text;
}

/** Route handlers, relative to src/app. */
export function routeFiles(): string[] {
  return filesUnder(app)
    .filter((path) => /(^|\/)route\.(ts|tsx|js|jsx)$/.test(path))
    .sort();
}

/** Pages, relative to src/app. */
export function pageFiles(): string[] {
  return filesUnder(app)
    .filter((path) => /(^|\/)page\.(ts|tsx|js|jsx)$/.test(path))
    .sort();
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/** The HTTP methods a route file exports. */
export function routeMethods(file: string): string[] {
  const text = read(join(app, file));
  const found = new Set<string>();
  for (const match of text.matchAll(
    /^export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/gm,
  )) {
    found.add(match[1]);
  }
  for (const match of text.matchAll(/^export\s+(?:const|let|var)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/gm)) {
    found.add(match[1]);
  }
  for (const block of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of block[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim() ?? "";
      if (METHODS.includes(name)) found.add(name);
    }
  }
  return [...found].sort();
}

/** Files under src that hold a "use server" directive, relative to src/app (or src/ if outside). */
export function actionFiles(): string[] {
  return filesUnder(src)
    .filter((path) => /\.(ts|tsx|js|jsx)$/.test(path))
    .filter((path) => /^\s*(?:\/\/[^\n]*\n\s*)*["']use server["']/.test(read(join(src, path))))
    .map((path) => (path.startsWith("app/") ? path.slice("app/".length) : `../${path}`))
    .sort();
}

/** What an actions file exports: its async functions, and the odd forms it should not use. */
export function actionExports(file: string): { functions: string[]; odd: string[] } {
  const text = read(join(app, file));
  const functions = new Set<string>();
  for (const match of text.matchAll(/^export\s+async\s+function\s+([A-Za-z_$][\w$]*)/gm)) {
    functions.add(match[1]);
  }
  const odd: string[] = [];
  for (const match of text.matchAll(/^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/gm)) {
    odd.push(match[1]);
  }
  for (const match of text.matchAll(/^export\s*(?:\*|\{)[^\n]*/gm)) {
    // `export type { ... }` is erased; anything else re-exports something.
    if (!/^export\s+type\b/.test(match[0])) odd.push(match[0]);
  }
  for (const match of text.matchAll(/^export\s+default\b/gm)) odd.push(match[0]);
  return { functions: [...functions].sort(), odd };
}

/** Names from `export const X_JOB = "name"` anywhere in src/lib. */
export function jobConstants(): Record<string, string> {
  const constants: Record<string, string> = {};
  for (const path of filesUnder(join(src, "lib")).filter((p) => p.endsWith(".ts"))) {
    for (const match of read(join(src, "lib", path)).matchAll(
      /^export\s+const\s+([A-Z0-9_]+_JOB)\s*=\s*"([^"]+)"/gm,
    )) {
      constants[match[1]] = match[2];
    }
  }
  return constants;
}

/** The job names jobHandlers() registers, including the ones under the e2e flag. */
export function registeredJobs(): string[] {
  const text = read(join(src, "server", "jobs", "handlers.ts"));
  const constants = jobConstants();
  const names = new Set<string>();
  for (const match of text.matchAll(/\[([A-Z0-9_]+_JOB)\]\s*:/g)) {
    const name = constants[match[1]];
    if (!name) throw new Error(`${match[1]} is not a job constant in src/lib.`);
    names.add(name);
  }
  for (const match of text.matchAll(/handlers\["([^"]+)"\]\s*=/g)) names.add(match[1]);
  return [...names].sort();
}

/** Exported job handlers anywhere in src/server (a `JobHandler` const or a function returning one). */
export function exportedHandlers(): { name: string; file: string }[] {
  const found: { name: string; file: string }[] = [];
  for (const path of filesUnder(join(src, "server")).filter((p) => p.endsWith(".ts"))) {
    const text = read(join(src, "server", path));
    for (const match of text.matchAll(
      /^export\s+(?:const\s+([A-Za-z_$][\w$]*)\s*:\s*JobHandler\b|(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*:\s*JobHandler\b)/gm,
    )) {
      found.push({ name: match[1] ?? match[2], file: `src/server/${path}` });
    }
  }
  return found;
}

/** Files (relative to the repo, forward slashes) that call runDueJobs. */
export function jobRunnerCallers(): string[] {
  return filesUnder(src)
    .filter((path) => /\.(ts|tsx)$/.test(path))
    .filter((path) => /\brunDueJobs\s*\(/.test(read(join(src, path))))
    .map((path) => `src/${path}`)
    .filter((path) => path !== "src/server/jobs/index.ts")
    .sort();
}

/** Files that would serve or guard requests outside the pages, routes and actions. */
export function otherEntryFiles(): string[] {
  const names = /(^|\/)(middleware|proxy)\.(ts|js|mjs|tsx)$/;
  const metadata = /(^|\/)(sitemap|robots|manifest|opengraph-image|twitter-image|icon|apple-icon)\.(ts|tsx|js|jsx|xml|txt|json|png|jpg|ico|svg)$/;
  const found: string[] = [];
  for (const path of filesUnder(src)) {
    if (names.test(path)) found.push(`src/${path}`);
    if (path.startsWith("app/") && metadata.test(path)) found.push(`src/${path}`);
  }
  for (const name of ["middleware.ts", "middleware.js", "proxy.ts", "proxy.js"]) {
    try {
      statSync(join(root, name));
      found.push(name);
    } catch {
      // Not there.
    }
  }
  return found.sort();
}

/** What is in `found` and not in `registered`, and the reverse. */
export function compare(found: readonly string[], registered: readonly string[]) {
  const listed = new Set(registered);
  const present = new Set(found);
  return {
    unlisted: found.filter((name) => !listed.has(name)),
    stale: registered.filter((name) => !present.has(name)),
  };
}

export { app, root, src };
