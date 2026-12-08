---
id: S28
epic: E03
title: Rules-based quick-add parser
status: ready
ui: false
size: M
depends_on: [S13]
mockup: ""
---

## User story
As a team member, I want typed text turned into task fields, so that adding work is fast.

## Acceptance criteria
- **Given** "Acme homepage review Friday high" and a client Acme **When** parsed **Then** client Acme, title "homepage review", due next Friday, priority High.
- **Given** an ambiguous client or date **When** parsed **Then** that field is left blank and flagged.
- **Given** a client the user cannot access **When** parsed **Then** it is not matched.

## Notes
MW-2, AI-2. Rules only, no AI/LLM (user decision).

## Test plan
- Unit: table of phrases, ambiguous cases and access filtering.
- E2E (Playwright): not applicable.
