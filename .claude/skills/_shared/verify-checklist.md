# Verify checklist

Run in order; stop at first failure and fix (max 3 loops, then report to user).

0. If Docker is not running, start Docker Desktop and run `npm run db:up` (then `npm run db:migrate`) before any database test; do not skip integration or e2e.
1. `npx tsc --noEmit`
2. `npm run lint`
3. `npx vitest run`
4. UI stories only:
   - `npx playwright test` — at least one test per UI-observable acceptance criterion.
   - New or changed specs also run with `--repeat-each=3` (both projects); one pass is not evidence.
   - Screenshots at 1280px and 390px saved to `e2e/__screenshots__/<story-id>-{desktop,mobile}.png`. Open each one and check it shows the state its name says; list any you did not open.
   - Compare against approved mockup (`mockup:` in story frontmatter): layout, copy, states, spacing, responsiveness. List every difference; fix or justify.
5. Prefer `npm run verify` for the whole run. Judge it by its own exit code and its last line (`all steps passed`), run without a pipe such as `| tail` (a pipe hides the exit code), or redirect to a file and check `$?`. In the background, write the code to a file (`npm run verify > log; echo "VERIFY_EXIT=$?" > exitfile`) and read that file: a background task's own exit code belongs to the wrapper, not to verify. Never set a story `done` before this passes.
   Before any Playwright or `npm run verify` run, check that no other runner is live (node processes of `playwright` or `next`, anything on ports 3100 and 5434 besides Docker): two runners share the database and `test-results` and produce scattered false failures. Wait for the other one; never kill a process you did not start.
   `npm run test:perf` is judged the same way: output to a file, exit code read, never through a pipe.
   If Docker will not start, a temporary native Postgres may be used while developing, but the final `npm run verify` before an epic is marked done runs on the Docker database.
   On a memory-tight machine (check free memory first), if plain `npm run verify` fails in Vitest with timeouts that differ each run and pass when re-run alone, run the same steps separately — `npx tsc --noEmit`, `npm run lint`, `npx vitest run --maxWorkers=3`, `npx playwright test`, `npm run test:perf` — each with output to a file and its exit code read, and record in the story that the single command was not used (E10).
   A story about a flaky test needs a root cause or a written decision to accept the flake; clean repeat runs alone do not close it.
   If the first full verify fails and a later one passes, the story file records the failed test names and their `--repeat-each` result before the story is set to `done`.
   Specs that depend on the weekday or date pin the clock. Before an epic-closing verify, run the date-dependent specs once with the system date faked to a weekend and to a month end.
6. Report: commands run, pass/fail, screenshot paths, deviations. Do not claim success for anything not actually run.
