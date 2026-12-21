import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const databaseImports = {
  message:
    "Reach tenant data through forWorkspace (@/server/data). Only src/server/{data,identity,email,whatsapp,jobs,inbound} may import the database client.",
  regexes: [
    // A module called db, by alias or relative path, however the path winds
    // (for example "@/server/data/../db").
    "^(@|\\.{1,2})/(.*/)?db(\\.[jt]sx?)?$",
    // The generated client.
    "(^|/)generated/(.*/)?prisma(/|$)",
  ],
};

// An unscoped client and workspace creation live there.
const identityImports = {
  message:
    "src/server/identity is not scoped to a workspace. Only src/server/{auth,identity} may import it; use requireActor or requireViewer, and forWorkspace.",
  regexes: ["^(@|\\.{1,2})/(.*/)?identity(\\.[jt]sx?)?(/.*)?$"],
};

/** Both rules for a set of banned imports. */
function restrict(...groups) {
  const banned = groups.flatMap(({ regexes, message }) =>
    regexes.map((regex) => ({ regex, message })),
  );
  // no-restricted-imports does not see import(). Selectors cannot contain "/".
  const dynamic = banned.flatMap(({ regex, message }) => {
    const pattern = regex.replaceAll("/", "\\u002F");
    return [
      `ImportExpression > Literal.source[value=/${pattern}/]`,
      `ImportExpression > TemplateLiteral.source > TemplateElement[value.raw=/${pattern}/]`,
    ].map((selector) => ({ selector, message }));
  });
  return {
    "no-restricted-imports": ["error", { patterns: banned }],
    "no-restricted-syntax": ["error", ...dynamic],
  };
}

const source = "*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // A file gets one of these three: a later block would replace, not add to,
  // the rules of an earlier one.
  {
    files: [`src/**/${source}`],
    ignores: [
      "src/server/db.ts",
      "src/server/{data,identity,email,whatsapp,auth,jobs,inbound}/**",
    ],
    rules: restrict(databaseImports, identityImports),
  },
  {
    files: [`src/server/auth/**/${source}`],
    rules: restrict(databaseImports),
  },
  {
    files: ["src/server/db.ts", `src/server/{data,email,whatsapp,jobs}/**/${source}`],
    rules: restrict(identityImports),
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated or produced by tooling:
    "src/generated/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
