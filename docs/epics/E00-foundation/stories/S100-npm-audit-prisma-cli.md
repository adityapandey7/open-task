---
id: S100
epic: E00
title: Triage npm audit findings under the Prisma CLI
status: done
ui: false
size: S
depends_on: [S03]
mockup: ""
---

## User story
As the owner of the product, I want every known advisory in our packages judged and dealt with, so that a new one is noticed instead of lost among old ones.

## Acceptance criteria
- **Given** the installed packages **When** `npm audit` runs **Then** each finding is either gone or written down here with the reason it does not matter.
- **Given** the fix **When** the Prisma commands we use run (`validate`, `generate`, `migrate deploy`, `migrate status`, `migrate diff`) **Then** they work as before.

## Notes
- Found: 4 high findings, all from two packages that only the `prisma` command line tool brings in.
  - `effect` up to 3.22.0 (GHSA-7589-6fvf-x4pw, a slow regular expression in template literals), through `@prisma/config`.
  - `mysql2` up to 3.24.6 (GHSA-f763-mv98-7rv9, SQL injection under one MySQL server mode).
- Neither is reachable in the app: `prisma` is a development tool, the app talks to PostgreSQL through `@prisma/adapter-pg`, and nothing here uses MySQL.
- npm's own fix is a step back to Prisma 6, which would break the app. Instead `package.json` has `overrides` that give `prisma` the fixed versions: `effect` 3.22.6 and `mysql2` 3.27.0.
- Remove the overrides once a Prisma release asks for fixed versions itself. An override that is left in place would hold those packages back.

## Results
- `npm audit`: 4 high before, 0 after.
- `prisma validate`, `migrate deploy`, `migrate status` and the schema comparison ran clean.

## Test plan
- `npm audit`, the Prisma commands above, and the full suite (its test databases are made with `migrate deploy`).
- E2E (Playwright): not applicable (no visible change).
