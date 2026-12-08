---
id: E00
slug: foundation
title: Foundation
status: done   # ready | in-progress | done
---

## Outcome
The app can be built and verified: every later story has a working scaffold, test harness, database and CI checks. This is an enabling epic with no product features.

## Scope
- Next.js (App Router) + TypeScript, lint, typecheck
- Vitest and Playwright (with 1280px and 390px screenshots)
- Postgres + Prisma (user decision)
- CI verify scripts

## Out of scope
- Any product feature, including sign-in (Auth.js arrives in E01)
- Product-wide non-goals: sprint management, CRM, invoicing/accounting, enterprise portfolio or resource planning

## Stories
- S01 — Scaffold Next.js + TypeScript with lint and typecheck (no UI, S)
- S02 — Vitest and Playwright harness with screenshots (no UI, S)
- S03 — Postgres, Prisma and resettable test database (no UI, S)
- S04 — CI verify scripts (no UI, S)

## Open questions
- CI is GitHub Actions (chosen by Claude). It has run on GitHub: one failing run was marked failed and later runs passed.
- Hosting provider and data region are not chosen.
- Update the Commands section of CLAUDE.md once this epic is done (CLAUDE.md marks the commands as placeholders).
