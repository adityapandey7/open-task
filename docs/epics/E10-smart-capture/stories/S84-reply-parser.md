---
id: S84
epic: E10
title: Rules-based reply parser
status: ready
ui: false
size: S
depends_on: [S02]
mockup: ""
---

## User story
As a team member, I want short replies understood, so that I can update tasks by message.

## Acceptance criteria
- **Given** "Done" or "Completed" **When** parsed **Then** intent is completion report.
- **Given** "Need 2 more days" **When** parsed **Then** intent is extend by 2 days.
- **Given** mixed, negated ("not done") or unknown text **When** parsed **Then** intent is unclear.
- **Given** quoted history and signatures **When** parsed **Then** they are ignored.

## Notes
Rules only, no AI/LLM (user decision). Used for email and WhatsApp. An extension on a task with no due date is left for a person.

## Test plan
- Unit: phrase table including negations and quoted text.
- E2E (Playwright): not applicable.
