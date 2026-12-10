// S31: a client-facing function without a registry entry fails the suite, and
// so does a portal page that does not ask for a client user.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PORTAL_REGISTRY } from "../../src/server/portal/registry";

const root = join(__dirname, "..", "..");
const portalDir = join(root, "src", "server", "portal");

/** Modules that hold helpers, not client-facing functions. Fixed on purpose. */
const HELPERS = ["registry.ts", "scope.ts", "serialise.ts"];

const sources = readdirSync(portalDir)
  .filter((file) => file.endsWith(".ts"))
  .map((file) => ({
    file,
    text: readFileSync(join(portalDir, file), "utf8"),
  }));
const facing = sources.filter(({ file }) => !HELPERS.includes(file));

const EXPORTED =
  /^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;

describe("the portal endpoint registry", () => {
  it("has at least one client-facing module", () => {
    expect(facing.length).toBeGreaterThan(0);
  });

  it("lists every function a portal module exports", () => {
    const exported = facing.flatMap(({ text }) =>
      [...text.matchAll(EXPORTED)].map((match) => match[1]),
    );
    expect(exported.length).toBeGreaterThan(0);
    const missing = exported.filter((name) => !(name in PORTAL_REGISTRY));
    expect(missing, `add a registry entry with a probe for: ${missing}`).toEqual(
      [],
    );
  });

  it("lists nothing that is no longer exported", () => {
    const exported = new Set(
      facing.flatMap(({ text }) =>
        [...text.matchAll(EXPORTED)].map((match) => match[1]),
      ),
    );
    const stale = Object.keys(PORTAL_REGISTRY).filter(
      (name) => !exported.has(name),
    );
    expect(stale).toEqual([]);
  });

  it("does not export by list or re-export, which the scan cannot see", () => {
    for (const { file, text } of facing) {
      expect(text, file).not.toMatch(/^export\s*(\{|\*|default)/m);
    }
  });

  it("gives every entry a probe", () => {
    for (const [name, entry] of Object.entries(PORTAL_REGISTRY)) {
      expect(typeof entry.probe, name).toBe("function");
    }
  });

  it("sees an unregistered function (the scan itself works)", () => {
    const sample = "export async function getPortalSecret() {}\n";
    expect([...sample.matchAll(EXPORTED)].map((m) => m[1])).toEqual([
      "getPortalSecret",
    ]);
  });
});

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(directory, entry.name))
      : [join(directory, entry.name)],
  );
}

describe("portal pages and routes", () => {
  const handlers = files(join(root, "src", "app", "(portal)")).filter((path) =>
    /[\\/](page|route)\.(tsx|ts)$/.test(path),
  );

  it("finds the portal pages", () => {
    expect(handlers.length).toBeGreaterThan(0);
  });

  it.each(handlers.map((path) => [path.slice(root.length + 1), path]))(
    "%s asks for a client user",
    (_name, path) => {
      // PortalPage is the component whose only job is requirePortalViewer.
      expect(readFileSync(path, "utf8")).toMatch(
        /\b(PortalPage|requirePortalViewer|requireClientActor)\b/,
      );
    },
  );

  it("PortalPage itself requires the portal viewer", () => {
    const page = join(
      root,
      "src",
      "app",
      "(portal)",
      "_components",
      "portal-page.tsx",
    );
    expect(readFileSync(page, "utf8")).toContain("requirePortalViewer()");
  });
});
