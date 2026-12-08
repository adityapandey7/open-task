import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../..", import.meta.url)),
});

async function violates(filePath: string, code: string, ruleId: string) {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.fatalErrorCount).toBe(0);
  return result.messages.some((m) => m.ruleId === ruleId);
}

const restricted = (filePath: string, specifier: string) =>
  violates(
    filePath,
    `import * as x from "${specifier}";\nexport { x };\n`,
    "no-restricted-imports",
  );

const restrictedDynamic = (filePath: string, source: string) =>
  violates(
    filePath,
    `export const x = () => import(${source});\n`,
    "no-restricted-syntax",
  );

describe("database import boundary", { timeout: 60_000 }, () => {
  it.each([
    ["src/app/page.tsx", "@/server/db"],
    ["src/app/page.tsx", "@/server/db.ts"],
    ["src/app/page.tsx", "../server/db"],
    ["src/app/team/page.tsx", "../../server/db"],
    ["src/server/thing.ts", "./db"],
    ["src/server/policy/thing.ts", "../db"],
    ["src/server/auth/thing.ts", "../db"],
    ["src/app/page.tsx", "@/generated/prisma/client"],
    ["src/app/page.tsx", "../generated/prisma/client"],
    ["src/server/policy/thing.ts", "../../generated/prisma/enums"],
    ["src/app/page.tsx", "@/server/./db"],
    ["src/app/page.tsx", "@/server/data/../db"],
    ["src/server/thing.ts", "./data/../db"],
    ["src/app/page.tsx", "@/generated/./prisma/client"],
  ])("blocks %s importing %s", async (file, specifier) => {
    expect(await restricted(file, specifier)).toBe(true);
  });

  it.each([
    ["src/app/page.tsx", '"@/server/db"'],
    ["src/app/page.tsx", "`@/server/db`"],
    ["src/server/policy/thing.ts", '"../db"'],
    ["src/app/page.tsx", '"@/server/data/../db"'],
    ["src/app/page.tsx", '"@/generated/prisma/client"'],
  ])("blocks %s dynamically importing %s", async (file, source) => {
    expect(await restrictedDynamic(file, source)).toBe(true);
  });

  it.each([
    ["src/server/data/thing.ts", '"../db"'],
    ["src/server/email/thing.ts", '"@/server/db"'],
    ["src/app/page.tsx", '"@/server/data"'],
  ])("allows %s dynamically importing %s", async (file, source) => {
    expect(await restrictedDynamic(file, source)).toBe(false);
  });

  it.each([
    ["src/server/data/thing.ts", "../db"],
    ["src/server/data/thing.ts", "../../generated/prisma/client"],
    ["src/server/identity/thing.ts", "@/server/db"],
    ["src/server/email/thing.ts", "../db"],
    ["src/app/page.tsx", "@/server/data"],
  ])("allows %s importing %s", async (file, specifier) => {
    expect(await restricted(file, specifier)).toBe(false);
  });
});
