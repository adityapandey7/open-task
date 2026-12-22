---
id: S134
epic: E10
title: Warn before "Send to client" shares a version that came by WhatsApp
status: done
ui: true
size: S
depends_on: [S35, S89]
mockup: "docs/epics/E10-smart-capture/mockups/S134-send-warning.html"
---

## User story
As an Admin or Manager, I want to be told when the version I am about to share arrived by WhatsApp, so that a quick work-in-progress photo does not reach the client by mistake.

## Acceptance criteria
- **Given** the newest deliverable version came by WhatsApp and was never shared **When** I open "Send to client" **Then** the dialog says so, names who sent it, and offers to open the file.
- **Given** the newest version was added in the app, or was already shared **When** I open the dialog **Then** there is no warning.

## Notes
Split from S133 (its other items are visual gaps and stay there). No extra click is required: the warning informs, Send still sends.

## Approval (2026-12-23)
Mockup approved under the standing delegation, not reviewed by the user.

## Outcome (2026-12-22)
Built as the mockup. Typecheck and lint clean; Vitest 3650/3650; full Playwright 1750 passed, 4 skipped, in one uninterrupted run; `npm run test:perf` passed. Desktop and mobile captures opened. Not covered by a test: a WhatsApp version that was already shared shows no warning.

## Test plan
- E2E (Playwright): one test per acceptance criterion, desktop and mobile.
