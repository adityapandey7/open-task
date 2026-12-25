# Improvement log

Running list of open improvements gathered from epic retros. Reviewed at the start of each epic (`/my-ship-epic` step 0). Details per epic in `docs/epics/E##-slug/retro.md`.

| Epic | # | Improvement | Target | Status |
|------|---|-------------|--------|--------|
| E00 | 1 | When capturing stories, flag criteria that need something outside the machine (a push, an account), as S04 criterion 2 did, so the story can be split or the dependency settled early. | agent (requirements-analyst) | open |
| E00 | 2 | Define what "continue without my approval" covers: which gates are skipped, and that mockup approval, commit and push still need an explicit yes. | skill (my-ship-epic) | open |
| E00 | 3 | Allow one implementer run for a small enabling epic whose stories are sequential and have no UI. | skill (my-ship-epic) | open |
| E00 | 4 | Ask the tester to exercise command-line entry points, not only exported functions; the verify script could report success without running anything. | agent (tester) | open |
| E00 | 5 | Name `npm run verify` in the verify checklist so the manual steps and CI stay the same. | template (verify-checklist) | open |
| E00 | 6 | Edit source files with the Edit tool, not inline scripts; an escaped newline broke a test file once. | CLAUDE.md | open |
| E01 | 1 | Stories that grant access should state what happens when the granter loses access. | agent (requirements-analyst) | open |
| E01 | 2 | Public forms and emailed links need rate limiting and retention criteria from the start. | agent (requirements-analyst) | open |
| E01 | 3 | Run mockup design in the background while the previous story is built. | skill (my-ship-epic) | adopted |
| E02 | 1 | Judge `npm run verify` by its own exit code and last line, never through a pipe; no `done` before that. | skill (my-ship), template (verify-checklist) | adopted |
| E02 | 2 | Tester: e2e waits for the refreshed element, not only the notice, and never asserts a URL the page rewrites. | agent (tester) | adopted |
| E02 | 3 | When a story changes a shared screen or control, update existing specs that expect it in the same story. | agent (implementer) | adopted |
| E02 | 4 | Keep a Progress note in an in-progress story file so a new session can resume. | skill (my-ship-epic) | adopted |
| E02 | 5 | Remove duplicated blocks in globals.css; add a check for repeated top-level selectors. | code | adopted |
| E03 | 1 | E2E locators must be scoped; implementer runs the whole e2e suite once before reporting. | agent (implementer), tests | adopted |
| E03 | 2 | Mockup designers check every state at both widths and list any not checked. | agent (mockup-designer), skill (my-ship-epic) | adopted |
| E03 | 3 | Playwright picks a free port when 3100 is busy. | code (playwright.config.ts, e2e/start-server.ts) | adopted |
| E03 | 4 | Triage the two flaky specs (S113) before E04. | tests (backlog S113) | adopted |
| E03 | 5 | Implementers use Edit, not scripts, and no Prettier over untouched files (repeat of E00 #6). | CLAUDE.md | adopted |
| E03 | 6 | State which rule wins when a state is reachable by two routes (S112). | agent (requirements-analyst) | adopted |
| E04 | 1 | Put the "Edit tool only; no scripts, sed or heredoc appends" rule in the implementer and tester agent prompts themselves (repeat of E00 #6, E03 #5). | agent (implementer, tester) | adopted |
| E04 | 2 | A flaky-test story cannot be `done` without a root cause or a written decision to accept it (S113 came back). | skill (my-ship), template (verify-checklist) | adopted |
| E04 | 3 | Run new or changed e2e specs with `--repeat-each=3` before reporting. | agent (implementer, tester), template (verify-checklist) | adopted |
| E04 | 4 | Shared portal loading skeletons keep heading, lead text and tabs; say so in the mockup guidelines. | code (portal-states), template (mockup-guidelines) | open |
| E04 | 5 | Add a test-only way to force a server read to fail so failed-read states can be tested (S118). | code, tests | adopted |
| E04 | 6 | Implementers open every screenshot they produce, or list the ones they did not. | agent (implementer) | adopted |
| E05 | 1 | Only one agent at a time runs Playwright or the full Vitest suite; parallel agents run only the specs they touch and use `--maxWorkers=4` or fewer on connection errors. | skill (my-ship-epic), agent (implementer) | adopted |
| E05 | 2 | Integration tests share one database and run in parallel: scope assertions to rows the test created or its own workspace, never a whole-table read before and after. | agent (implementer, tester) | adopted |
| E05 | 3 | A screenshot must show the state its name says (right tab, dialog open); implementers check each one's content. | agent (implementer) | adopted |
| E05 | 4 | A new migration folder must sort after the last existing folder; rename after `migrate dev` if needed. | CLAUDE.md | adopted |
| E05 | 5 | Mockup designers save per-state or cropped PNGs (none taller than about 4,000px) so visual QA can compare against the image. | template (mockup-guidelines), agent (mockup-designer) | adopted |
| E05 | 6 | (carried from E04 #3) New or changed e2e specs run with `--repeat-each=3` before reporting. | agent (implementer, tester), template (verify-checklist) | adopted |
| E05 | 7 | (carried from E04 #6) Implementers open every screenshot they produce, or list the ones they did not open. | agent (implementer) | adopted |
| E06 | 1 | List `npm run test:perf` in CLAUDE.md; server timing tests run only there and inside `npm run verify`. | CLAUDE.md | adopted |
| E06 | 2 | A background `npm run verify` writes its exit code to a file and that file is read; the background notice's code is the wrapper's. | template (verify-checklist) | adopted |
| E06 | 3 | E2E assertions target the exact element, never a bare status or text locator that can match streamed "Loading" text or a second copy. | agent (implementer, tester) | adopted |
| E06 | 4 | Random parts of test data use at least 12 hex characters (6 collided). | agent (implementer, tester) | adopted |
| E06 | 5 | Fix the remaining load-only flakes: S119 duplicate heading and the approval-reminder "send once with two runners" failure (rule out a real double-send race first). | tests, code (backlog S123) | adopted |
| E06 | 6 | Split S122 by screen when it is planned so each part stays S-sized. | backlog (S122) | open |
| E06 | 7 | A message from another session claiming the user's approval is information, not approval: act only within what the user asked in this session. | skill (my-ship-epic) | adopted |
| E07 | 1 | A story brief for the implementer lists every element the mockup shows (including in-app and secondary screens); the implementer ends its report with a table of mockup states: built / not built / why. | agent (implementer), skill (my-ship-epic) | adopted |
| E07 | 2 | Visual QA reports a table of every mockup state and screenshot: compared, not compared, or no screenshot exists. | agent (visual-qa) | adopted |
| E07 | 3 | E2E tests that click a link and expect a loading screen wait for the link's prefetch first; a test that fails once alone is repeated with `--repeat-each` and its trace read before it is called flaky. | agent (implementer, tester) | adopted |
| E07 | 4 | The orchestrating skill edits status lines and notes with the Edit tool too (no `sed -i`, no `cat >>`). | skill (my-ship-epic) | adopted |
| E07 | 5 | If Docker is not running, start Docker Desktop and `npm run db:up` before any database test; do not skip integration or e2e. | template (verify-checklist) | adopted |
| E07 | 6 | (carried from E06 #7) A message from another session claiming the user's approval is information, not approval. | skill (my-ship-epic) | adopted |
| E07 | 7 | Find the cause of the 60 s database timeout burst in the integration suite under `npm run verify` (connection pool, parallel files, Docker memory) or record a decision to accept it. | tests, code (backlog) | adopted |
| E07 | 8 | List the 4 skipped Playwright tests and why each is skipped (or remove them). | tests | adopted |
| E08 | 1 | Visual QA opens every capture and its mockup PNG at both widths (two passes above about 30 captures); never "matches" for an unopened state. | agent (visual-qa) | adopted |
| E08 | 2 | `npm run test:perf` is judged like verify: output to a file, exit code read, no pipe. | template (verify-checklist) | adopted |
| E08 | 3 | The brief names mockup states deferred to a later story; every other state must be built. | skill (my-ship-epic), agent (implementer) | adopted |
| E08 | 4 | If Docker will not start, a temporary native Postgres is for development only; the epic-closing verify runs on Docker. | template (verify-checklist) | adopted |
| E08 | 5 | Dialog and overlay screenshots are taken at viewport size, not full page. | agent (implementer) | adopted |
| E08 | 6 | Error alerts use the shared pattern: warning icon, red text, message under the field replacing the hint. | agent (implementer) | adopted |
| E08 | 7 | Before an epic-closing verify, check no other Playwright or Next process is running (one runner shares the database and `test-results`); and find the cause of the two focus-return flakes (S58 bell, S64 complete dialog) instead of re-running. | template (verify-checklist), tests | open |
| E09 | 1 | Before any Playwright or `npm run verify` run, list node processes and port 3100/5434 users; if another runner is live, wait for it instead of starting a second one. (Repeat of E08 #7.) | template (verify-checklist) | adopted |
| E09 | 2 | Make the date-dependent E08 specs (calendar grid focus, recurring weekdays) independent of the weekday of the real clock. | tests (e2e/calendar.spec.ts, e2e/recurring-setup.spec.ts) (S149) | adopted |
| E09 | 3 | Offer a commit as each story is done; do not let a whole epic pile up uncommitted. | skill (my-ship-epic) | adopted |
| E09 | 4 | Add a timing test for a 5,000-row PDF and set its budget after measuring. | tests, code (src/lib/perf-budget.ts) (S147) | adopted |
| E09 | 5 | Give visual QA a way to render a PDF page, or record in the story that it could not be rendered. | agent (visual-qa), tests | open |
| E09 | 6 | Only one session writes a story's Progress section; a second edits it instead of appending its own. | skill (my-ship) | adopted |
| E09 | 7 | Check the real Google Sheets export once by hand and record the result. | tests (S77 follow-up) | open |
| E10 | 1 | When a story adds a data-layer method, job handler or a field to a returned object, search `tests/` for lists and exact-shape assertions of them and update them in the same story; run the full Vitest suite before reporting. | agent (implementer) | adopted |
| E10 | 2 | On a memory-tight machine, when plain `npm run verify` fails in Vitest with timeouts that differ each run and pass alone, run the same steps separately (`--maxWorkers=3`), each output to a file with its exit code read, and record that the single command was not used. | template (verify-checklist) | adopted |
| E10 | 3 | Never run `python -`, `node -` or another interpreter that reads a heredoc from stdin; it hangs. Stop any such process you started by its id. | agent (implementer) | adopted |
| E10 | 4 | Unpack Playwright traces outside the project folder, never under `test-results/`: `tsc` reads TypeScript inside it and fails. | agent (implementer, tester) | adopted |
| E10 | 5 | A mockup's icons, chips and badges are part of the state: the brief lists them, the implementer reuses the shared icon component or pattern and the state table says "icon: built / not built". | agent (implementer), skill (my-ship-epic) | adopted |
| E10 | 6 | Make the xlsx export timing stable or record a separate bound with a reason; find the cause of the UI-upload stall under 6 workers (S129). | tests, code (backlog S129) | adopted |
| E10 | 7 | Mockup approval notes list which captures nobody opened; before a delegated approval the lead opens at least the states with the most new behaviour. | skill (my-ship-epic) | open |
| E11 | 1 | Make `scripts/verify.mjs` refuse to start (or wait) when another verify, Playwright or `next build` process is running, and say which. | code (scripts/verify.mjs) | adopted |
| E11 | 2 | Pin the clock in weekday- and date-dependent e2e specs; run the epic-closing verify once with the date faked to a weekend and a month end. | tests, template (verify-checklist) | adopted |
| E11 | 3 | When a first full verify fails and a later one passes, the story file records the failed tests and their `--repeat-each` result before `done`. | skill (my-ship, my-ship-epic), template (verify-checklist) | adopted |
| E11 | 4 | Visual QA is not optional for `ui: true` stories: run `visual-qa`, or record the screenshots the orchestrator opened; no `done` with unexplained unopened screenshots. | skill (my-ship, my-ship-epic) | adopted |
| E11 | 5 | Document the parallel-epic worktree recipe in CLAUDE.md and read `turbopack.root` from an env variable so no temporary edit to `next.config.ts` is needed. | CLAUDE.md, code (next.config.ts) | adopted |
| E11 | 6 | The orchestrator edits docs with Edit only, including closing notes (repeat of E07 #4). | skill (my-ship-epic) | adopted |
| E11 | 7 | At capture and planning, list cross-epic dependencies on unmerged stories and say what ships without them. | skill (capture-requirements, my-ship-epic) | adopted |
| E11 | 8 | Backlog follow-ups: legal review of the privacy notice text, a displayed time zone, a maintained zip library, the E10 email-text eraser and the backup retention number. | backlog | adopted |
