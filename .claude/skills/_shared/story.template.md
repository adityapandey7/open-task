---
id: S01
epic: E01
title: Story title
status: ready   # draft | ready | mockup-pending | mockup-approved | in-progress | done
ui: false       # true if any user-visible UI is added or changed
size: S         # S | M  (split L)
depends_on: []
mockup: ""      # e.g. docs/epics/E01-x/mockups/S01-x.html (ui stories)
---

## User story
As a <user>, I want <capability>, so that <benefit>.

## Acceptance criteria
- **Given** ... **When** ... **Then** ...
- ...

## Notes
Constraints, edge cases, API/data hints.

## Test plan
- Unit: ...
- E2E (Playwright): one test per acceptance criterion where UI-observable.
