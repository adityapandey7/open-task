---
id: S113
epic: E00
title: Triage flaky e2e tests
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want e2e failures to mean something, so that a red run is a real problem.

## Acceptance criteria
- **Given** e2e/clients.spec.ts "an Admin whose role changed while editing is refused" (seen once on mobile: strict-mode duplicate h2) **When** run 20 times per project **Then** it passes every time, or the cause is found and fixed.
- **Given** e2e/deliverable.spec.ts "bad links and files are rejected" (seen once: ECONNRESET on a 27 MB upload) **When** run 20 times per project **Then** it passes every time, or the cause is found and fixed.
- **Given** a fix **When** made **Then** it removes the race or the cause; it does not add retries or longer timeouts to hide it.

## Notes
Seen during E03 (2026-12-09). If a cause is a product bug, fix it or record it as a draft story.

## Test plan
- E2E: `--repeat-each=20` for both specs on both projects, then the full `npm run verify`.

## Outcome (2026-12-09)
- clients.spec: reproduced (1 in 40, mobile). Cause: after Close the page refreshes and a hidden leftover `<h2>No clients to show</h2>` briefly exists next to the visible one; `getByText` matches hidden elements, so it broke strict mode. Not a product bug. Fixed by asserting `getByRole("heading", { level: 2, ... })`; 40/40 passed afterwards.
- deliverable.spec: NOT reproduced (40/40 passed over 20 runs per project), so nothing was changed and no fix is claimed. The cause of the one ECONNRESET is unknown. The upload route drains oversized bodies (`drain()` in src/app/api/tasks/[id]/deliverable/route.ts), which may postdate the failure; its early returns (403, 401, 409, 400 on headers) do not drain, so a large body sent there could still be reset. Add draining there only if the failure recurs; its trace should show whether the reset hit the 26 MiB refused post or the 25 MiB accepted one.

## Recurrence (2026-12-10, found in the E04 wrap-up)
The 27 MB upload `ECONNRESET` came back on mobile in a full `npm run verify`. Root cause found by code analysis (could not be reproduced beforehand): in `src/app/api/tasks/[id]/deliverable/route.ts` the handler called `body.values()` up front, which locks the request stream, so the later `drain(body)` threw a locked-stream TypeError that its `catch {}` swallowed; an upload refused before reading therefore left about 26 MB unread and the server could reset the connection. Fixed with a lazy `chunks(body)` generator and a `refuse()` helper that drains on the early 403/401/409/400 returns. 180 passes of `deliverable.spec.ts` (10 repeats x 2 projects) and a clean full verify afterwards. No test asserts the oversized-upload answer deterministically under load.
