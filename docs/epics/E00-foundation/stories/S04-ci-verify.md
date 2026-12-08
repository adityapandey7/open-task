---
id: S04
epic: E00
title: CI verify scripts
status: done
ui: false
size: S
depends_on: [S02, S03]
mockup: ""
---

## User story
As a developer, I want one verify command run by CI, so that broken changes are caught.

## Acceptance criteria
- **Given** a clean checkout **When** the verify command runs **Then** typecheck, lint, unit and e2e run in order.
- **Given** any step fails **When** CI runs **Then** the build is marked failed.

## Notes
CI platform is not chosen and the folder is not yet a git repository. Follow `.claude/skills/_shared/verify-checklist.md` for step order.

## Test plan
- Unit: run the verify command with a deliberately failing step and confirm a non-zero exit.
- E2E (Playwright): not applicable.

## Verification status (2026-12-08)
Criterion 1 passed. Criterion 2 is only partly verified: each step's failure gives a non-zero local exit and the workflow passes actionlint, but it has never run on GitHub. Stays in-progress until a pushed run is seen to pass, and a failing run to be marked failed.

Update: done. GitHub Actions run 1 was marked failed on a failing test; runs 2 (9801a62) and 3 (f51c553) passed.
