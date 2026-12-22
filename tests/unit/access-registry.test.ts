// E11 S90: the access-control registry covers everything that exists in src/.
// A new route, page, server action or job handler that is not in
// tests/support/access-registry.ts fails here; so does an entry that points at
// nothing. The steps to register one are at the top of that file.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  CALLERS,
  JOB_RUNNER_CALLERS,
  JOBS,
  PAGES,
  ROUTES,
  type Caller,
} from "../support/access-registry";
import {
  actionExports,
  actionFiles,
  app,
  compare,
  exportedHandlers,
  jobRunnerCallers,
  otherEntryFiles,
  pageFiles,
  registeredJobs,
  root,
  routeFiles,
  routeMethods,
} from "../support/access-scan";
import { AREAS, canOpen, type AreaId } from "../../src/server/policy/areas";
import { ROLES, scopeFor, type Role } from "../../src/server/policy/permissions";

const CALLER_ROLE: Partial<Record<Caller, Role>> = {
  admin: "ADMIN",
  adminB: "ADMIN",
  manager: "MANAGER",
  member: "MEMBER",
  guest: "GUEST",
  clientX: "CLIENT",
  clientY: "CLIENT",
};

describe("the comparison itself", () => {
  it("names what is on disk and not listed, and what is listed and not on disk", () => {
    expect(compare(["a", "b", "new"], ["a", "b", "gone"])).toEqual({
      unlisted: ["new"],
      stale: ["gone"],
    });
    expect(compare(["a"], ["a"])).toEqual({ unlisted: [], stale: [] });
  });
});

describe("route handlers", () => {
  it("are all listed, and every listed one exists", () => {
    expect(compare(routeFiles(), Object.keys(ROUTES))).toEqual({ unlisted: [], stale: [] });
  });

  it("list every method they export, and no other", () => {
    for (const file of routeFiles()) {
      expect(Object.keys(ROUTES[file] ?? {}).sort(), file).toEqual(routeMethods(file));
    }
  });

  it("have a class, and the public ones their own checks", () => {
    for (const [file, methods] of Object.entries(ROUTES)) {
      for (const [method, entry] of Object.entries(methods)) {
        const name = `${method} ${file}`;
        if (entry === "inert") {
          expect(method, name).toBe("HEAD");
        } else if (entry.class === "public") {
          expect(entry.checks.length, name).toBeGreaterThan(0);
        } else if (entry.class === "role-gated") {
          expect(entry.gate, name).toBeTruthy();
        }
      }
    }
  });
});

describe("server actions", () => {
  it("files are all listed, and every listed one exists", () => {
    expect(compare(actionFiles(), Object.keys(ACTIONS))).toEqual({ unlisted: [], stale: [] });
  });

  it("export only async functions, each listed", () => {
    for (const file of actionFiles()) {
      const { functions, odd } = actionExports(file);
      expect(odd, `${file} exports something that is not an async function`).toEqual([]);
      expect(Object.keys(ACTIONS[file] ?? {}).sort(), file).toEqual(functions);
    }
  });

  it("have a class, a gate when role-gated, and public ones their own checks", () => {
    for (const [file, entries] of Object.entries(ACTIONS)) {
      for (const [name, entry] of Object.entries(entries)) {
        if (entry.class === "public") {
          expect(entry.checks.length, `${file} ${name}`).toBeGreaterThan(0);
        } else if (entry.class === "role-gated") {
          expect(entry.gate, `${file} ${name}`).toBeTruthy();
        }
      }
    }
  });
});

describe("pages", () => {
  it("are all listed, and every listed one exists", () => {
    expect(compare(pageFiles(), Object.keys(PAGES))).toEqual({ unlisted: [], stale: [] });
  });

  it("behind an area name an area that exists and the roles the policy gives it", () => {
    for (const [file, entry] of Object.entries(PAGES)) {
      if (entry.class !== "area") continue;
      expect(Object.hasOwn(AREAS, entry.area), file).toBe(true);
      const allowed = ROLES.filter((role) => canOpen(role, entry.area as AreaId));
      expect([...entry.roles].sort(), file).toEqual([...allowed].sort());
      expect(entry.roles, file).not.toContain("CLIENT");
    }
  });

  it("behind an area say so in their own source", () => {
    for (const [file, entry] of Object.entries(PAGES)) {
      if (entry.class !== "area") continue;
      const text = readFileSync(join(app, file), "utf8");
      expect(text, file).toContain("AreaPage");
      expect(text, file).toMatch(new RegExp(`area=["']${entry.area}["']`));
    }
  });
});

describe("job handlers", () => {
  it("are all listed by name, and every listed one is registered", () => {
    expect(compare(registeredJobs(), JOBS.map((job) => job.name))).toEqual({ unlisted: [], stale: [] });
  });

  it("are all wired into jobHandlers(): an exported handler nobody registers is a loose end", () => {
    const wired = readFileSync(join(root, "src", "server", "jobs", "handlers.ts"), "utf8");
    // A factory that makes a handler is used by the one that is wired.
    const factories = [
      "createImportRunHandler",
      "createExportHandler",
      "createAccessHandler",
      "createExpireHandler",
    ];
    for (const { name, file } of exportedHandlers()) {
      if (factories.includes(name)) continue;
      expect(wired, `${name} in ${file}`).toContain(name);
    }
  });

  it("each name a test file that proves its workspace scope", () => {
    for (const job of JOBS) {
      expect(existsSync(join(root, job.coveredBy)), `${job.name}: ${job.coveredBy}`).toBe(true);
    }
  });

  it("are started only by the cron route and the development poll loop", () => {
    expect(jobRunnerCallers()).toEqual([...JOB_RUNNER_CALLERS].sort());
  });
});

describe("other ways in", () => {
  it("there is no middleware, proxy or metadata route that the registry does not know of", () => {
    expect(otherEntryFiles()).toEqual([]);
  });
});

describe("the registry's own consistency", () => {
  const entries = [
    ...Object.entries(ACTIONS).flatMap(([file, list]) =>
      Object.entries(list).map(([name, entry]) => [`${file} ${name}`, entry] as const),
    ),
    ...Object.entries(ROUTES).flatMap(([file, methods]) =>
      Object.entries(methods).map(([name, entry]) => [`${name} ${file}`, entry] as const),
    ),
  ];

  it("lets no caller whose role has no scope for the gate succeed", () => {
    for (const [name, entry] of entries) {
      if (typeof entry === "string" || entry.class === "public" || !entry.gate) continue;
      for (const caller of entry.allow ?? []) {
        const role = CALLER_ROLE[caller];
        expect(role, `${name}: ${caller}`).toBeDefined();
        if (entry.class === "portal") continue;
        expect(scopeFor(role!, entry.gate), `${name} allows ${caller}`).not.toBe("none");
      }
    }
  });

  it("allows only callers that exist, and never 'none'", () => {
    for (const [name, entry] of entries) {
      if (typeof entry === "string" || entry.class === "public") continue;
      for (const caller of entry.allow ?? []) {
        expect(CALLERS, name).toContain(caller);
        expect(caller, name).not.toBe("none");
      }
    }
  });

  it("keeps portal entries to client users, and gives a client user no other entry unless the role table does", () => {
    for (const [name, entry] of entries) {
      if (typeof entry === "string" || entry.class === "public") continue;
      const allowed = entry.allow ?? [];
      if (entry.class === "portal") {
        for (const caller of allowed) {
          expect(["clientX", "clientY"], `${name} allows ${caller}`).toContain(caller);
        }
      } else if (entry.class !== "any") {
        for (const caller of ["clientX", "clientY"] as const) {
          if (!allowed.includes(caller)) continue;
          // Only where the role table itself gives a client user the action.
          expect(entry.gate, `${name} allows ${caller} with no gate`).toBeTruthy();
          expect(scopeFor("CLIENT", entry.gate!), `${name} allows ${caller}`).not.toBe("none");
        }
      }
    }
  });

  it("states a gate for every entry that lets a client user in", () => {
    for (const [name, entry] of entries) {
      if (typeof entry === "string" || entry.class === "public") continue;
      if ("foreign" in entry && entry.foreign) {
        expect(entry.allow?.length ?? 0, `${name} has foreign calls but allows no one`).toBeGreaterThan(0);
      }
    }
  });
});
