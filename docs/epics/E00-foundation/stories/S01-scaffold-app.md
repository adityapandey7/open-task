---
id: S01
epic: E00
title: Scaffold Next.js + TypeScript with lint and typecheck
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want a scaffolded app with lint and typecheck, so that later stories start from a working base.

## Acceptance criteria
- **Given** a fresh clone **When** I install and run `npm run dev` **Then** the app serves a page without errors.
- **Given** the scaffold **When** I run `npx tsc --noEmit` and `npm run lint` **Then** both exit 0.

## Notes
Next.js App Router + TypeScript. The default starter page is not a product screen, so no mockup is needed.

## Test plan
- Unit: none; the typecheck and lint commands are the checks.
- E2E (Playwright): not applicable (harness arrives in S02).
