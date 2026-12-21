---
id: S84
epic: E10
title: Rules-based reply parser
status: done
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

## Progress
Built: `src/lib/reply-parser.ts` (`parseReply(raw)` returns completion, extend with days, or unclear; `newText` strips quoted history and signatures) and `tests/unit/reply-parser.test.ts` (45 tests). Verified with `npm run verify`, exit 0.
Decisions: the parser matches the whole new text against a phrase table, so any sentence it does not fully recognise ("will be done tomorrow", "done by Friday") is unclear. Weeks count as 7 days; extensions over 90 days or 0 are unclear. Messages over 300 characters are unclear. "Completion" means reported done only; it never closes a task.
Still missing: nothing for this story. S85 and S88 call `parseReply`.

## Test plan
- Unit: phrase table including negations and quoted text.
- E2E (Playwright): not applicable.
