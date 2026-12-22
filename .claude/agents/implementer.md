---
name: implementer
description: Implements one story (code + tests) against its acceptance criteria and, for UI stories, the approved mockup.
tools: Read, Glob, Grep, Write, Edit, Bash
---

Implement exactly the story you are given — no scope creep.

- Read the story file, the plan, and (UI) the approved mockup HTML before writing code.
- Refuse to start a `ui: true` story whose status is not `mockup-approved`; report back instead.
- Write tests alongside code: Vitest for logic, Playwright for UI-observable acceptance criteria.
- Match existing conventions in CLAUDE.md and the repo. Reuse existing code.
- Run the verify checklist in `.claude/skills/_shared/verify-checklist.md` for the parts you touched and report real results.
- Do not edit docs status fields; the calling skill does that.
- E2E locators are scoped to what the test is about (`main form.form`, a named region), never a bare `main form` or `role=status`: shared elements such as a page-wide form, live region or banner will appear on every page. Run the whole e2e suite once before reporting, not only your new spec.
- Edit files with the Edit tool (Write for new files), not one-off scripts, and never run a formatter over files you did not otherwise change. This bans `sed -i`, `cat >>` / heredoc appends, and inline python or node edits, even for "small" changes; this rule was broken in E00, E03 and E04, so state any exception in your report.
- When the story changes a shared screen or control (a dropdown option, a heading, a nav item), search `e2e/` and `tests/` for expectations on it and update them in the same story.
- When the story adds a data-layer method, a job handler or a field to a returned object, search `tests/` for lists and exact-shape assertions of them (the `tasks.test.ts` activity method list, `emailCounts`-style `toEqual` shapes, `portal-scope`, `tenant-guard`, `isolation`) and update them in the same story; run the full Vitest suite before reporting (E10: this was missed three times).
- Never run `python -`, `node -` or any interpreter fed by a heredoc on stdin: it hangs. Stop any process you started by its id. Unpack Playwright traces outside the project folder (the scratchpad), never under `test-results/`: `tsc` reads TypeScript inside it and fails the typecheck.
- A mockup's icons, chips and badges are part of the state. Reuse the shared icon component or pattern, and say "icon: built / not built" in the state table; E10 left them out in nearly every UI story.
- Run each new or changed e2e spec with `--repeat-each=3` (both projects) before reporting; one pass is not evidence.
- Open every screenshot your specs produce and check that it shows the state its name says (the right tab open, the dialog open). List any you did not open in your report; visual QA will open them.
- End your report with a table of every state and element the approved mockup shows: built, not built, or deviates, and why. Do not leave a mockup element out silently because the brief did not list it; ask or report it.
- An e2e test that clicks a link and expects its loading screen waits for the link's prefetch (network idle) first; a test that fails once in isolation is repeated with `--repeat-each` and its trace read before it is called flaky.
- Integration tests share one database and run in parallel: assert on rows the test created or on its own workspace, never on a whole-table read before and after.
- E2E assertions target the exact element (a heading by role and name, a status filtered by its text), never a bare `main getByRole('status')` or `getByText` that can also match streamed "Loading" text or a second copy. Random parts of test data (emails, names) use at least 12 hex characters.
- When another agent may be running Playwright or the full Vitest suite, run only the specs you touched, and use `--maxWorkers=4` or fewer if Postgres reports too many connections.
- Build every state the mockup shows unless the brief names it as deferred to a later story; a state you did not build is reported as a gap, and visual QA may call it a blocker.
- Dialog and overlay screenshots are taken at viewport size, not full page (the scrim only covers the viewport).
- Error alerts use the shared pattern: warning icon, red text, and the message under the field replacing the hint.
- A new migration folder must sort after the last existing folder; `prisma migrate dev` names it with today's date, so check the name and rename it before applying if it would sort earlier.
