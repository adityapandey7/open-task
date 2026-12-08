import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const databaseImportMessage =
  "Reach tenant data through forWorkspace (@/server/data). Only src/server/{data,identity,email} may import the database client.";

const databaseImports = [
  // A module called db, by alias or relative path, however the path winds
  // (for example "@/server/data/../db").
  "^(@|\\.{1,2})/(.*/)?db(\\.[jt]sx?)?$",
  // The generated client.
  "(^|/)generated/(.*/)?prisma(/|$)",
];

// no-restricted-imports does not see import(). Selectors cannot contain "/".
const dynamicDatabaseImports = databaseImports.flatMap((regex) => {
  const pattern = regex.replaceAll("/", "\\u002F");
  return [
    `ImportExpression > Literal.source[value=/${pattern}/]`,
    `ImportExpression > TemplateLiteral.source > TemplateElement[value.raw=/${pattern}/]`,
  ].map((selector) => ({ selector, message: databaseImportMessage }));
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    ignores: ["src/server/db.ts", "src/server/{data,identity,email}/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: databaseImports.map((regex) => ({
            regex,
            message: databaseImportMessage,
          })),
        },
      ],
      "no-restricted-syntax": ["error", ...dynamicDatabaseImports],
    },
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
