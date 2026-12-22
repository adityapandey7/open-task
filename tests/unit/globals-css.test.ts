// S109: globals.css once held whole blocks twice, and the second copy silently
// won. A top-level selector may now appear once; edit the rule that is there.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FILE = "src/app/globals.css";
const css = readFileSync(join(__dirname, "..", "..", FILE), "utf8");

/**
 * Selectors that still appear exactly twice. Merging the two rules would carry a
 * declaration past another rule of equal specificity that gives the same property
 * a different value, so it could change what is on screen. Do not add to this
 * list: merge instead.
 */
const KNOWN_REPEATS: Record<string, string> = {
  ".drawer":
    "position, inset, margin, border, height, max sizes and color would pass .empty, .dialog, .skiplink and others",
  ".skel": "max-width would pass .plist, .rows, .section, .form and others",
  ".dmore a": "gap would pass .tabsnav a and .hsum a",
};

interface TopLevelRule {
  selector: string;
  line: number;
}

/** One spelling per selector: `.a > .b` and `.a>.b` are the same rule. */
function normalise(selector: string): string {
  return selector
    .replace(/\s+/g, " ")
    .replace(/ ?([>+~,]) ?(?![^[]*\])/g, "$1")
    .trim();
}

/** Every style rule outside an at-rule, with the line its selector starts on. */
function topLevelRules(source: string): TopLevelRule[] {
  // Blank out comments and strings' braces, keeping every offset and newline.
  const text = source.replace(
    /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
    (match) =>
      match.startsWith("/*")
        ? match.replace(/[^\n]/g, " ")
        : match.replace(/[{};]/g, "_"),
  );
  const rules: TopLevelRule[] = [];
  let depth = 0;
  let line = 1;
  // The text since the last top-level rule, and the line it begins to say something.
  let prelude = "";
  let preludeLine = 1;
  for (const char of text) {
    if (char === "\n") line += 1;
    if (char === "{") {
      const selector = normalise(prelude);
      if (depth === 0 && !selector.startsWith("@")) {
        rules.push({ selector, line: preludeLine });
      }
      depth += 1;
      prelude = "";
    } else if (char === "}") {
      depth -= 1;
    } else if (depth === 0) {
      if (prelude.trim() === "") preludeLine = line;
      prelude = char === ";" ? "" : prelude + char;
    }
  }
  if (depth !== 0) throw new Error(`unbalanced braces: depth ${depth} at the end`);
  return rules;
}

/** What is wrong with a stylesheet, one readable line per problem. */
function repeatProblems(
  source: string,
  known: Record<string, string> = {},
): string[] {
  const lines = new Map<string, number[]>();
  for (const { selector, line } of topLevelRules(source)) {
    lines.set(selector, [...(lines.get(selector) ?? []), line]);
  }
  const repeated = [...lines]
    .filter(([selector, at]) => at.length > (selector in known ? 2 : 1))
    .map(
      ([selector, at]) =>
        `"${selector}" is repeated at lines ${at.join(" and ")} of ${FILE}: keep one rule`,
    );
  const stale = Object.keys(known)
    .filter((selector) => (lines.get(selector)?.length ?? 0) < 2)
    .map(
      (selector) =>
        `"${selector}" is no longer repeated: remove it from KNOWN_REPEATS`,
    );
  return [...repeated, ...stale];
}

describe("globals.css", () => {
  it("has no repeated top-level selector outside the known list", () => {
    expect(topLevelRules(css).length).toBeGreaterThan(1000);
    const problems = repeatProblems(css, KNOWN_REPEATS);
    expect(problems, problems.join("\n")).toEqual([]);
  });
});

describe("the repeated selector check", () => {
  it("names the selector and both lines", () => {
    expect(repeatProblems(".a {\n  top: 0;\n}\n\n.b {}\n.a {\n}\n")).toEqual([
      `".a" is repeated at lines 1 and 6 of ${FILE}: keep one rule`,
    ]);
  });

  it("sees through spacing, line breaks and comments", () => {
    const source =
      "/* .x { */\n.a > .b,\n.c {}\n/* note */ .a>.b, .c {}\n.d{}.d{}";
    expect(repeatProblems(source)).toEqual([
      `".a>.b,.c" is repeated at lines 2 and 4 of ${FILE}: keep one rule`,
      `".d" is repeated at lines 5 and 5 of ${FILE}: keep one rule`,
    ]);
  });

  it("leaves at-rules, selector lists and quoted braces alone", () => {
    const source = [
      '@import "x.css";',
      ".a { content: '}'; }",
      "@media (max-width: 760px) { .a { top: 0; } .a { top: 1px; } }",
      "@keyframes k { from { top: 0; } to { top: 1px; } }",
      ".a, .b {}",
      ".b {}",
    ].join("\n");
    expect(repeatProblems(source)).toEqual([]);
  });

  it("accepts a known repeat twice, not three times", () => {
    const known = { ".a": "reason" };
    expect(repeatProblems(".a {}\n.a {}", known)).toEqual([]);
    expect(repeatProblems(".a {}\n.a {}\n.a {}", known)).toEqual([
      `".a" is repeated at lines 1 and 2 and 3 of ${FILE}: keep one rule`,
    ]);
  });

  it("fails when a known repeat is gone", () => {
    expect(repeatProblems(".a {}", { ".a": "reason" })).toEqual([
      '".a" is no longer repeated: remove it from KNOWN_REPEATS',
    ]);
  });
});
