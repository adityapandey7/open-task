---
id: S39
epic: E04
title: Portal Activity log
status: done
ui: true
size: S
depends_on: [S33, S37]
mockup: "docs/epics/E04-client-portal/mockups/S39-portal-activity.html"
---

## User story
As a client, I want an activity log of shared work, so that I can see what happened and when.

## Acceptance criteria
- **Given** shared changes **When** a client opens Activity **Then** they are listed with who and when.
- **Given** Internal changes or comments **When** listed **Then** they do not appear.

## Notes
Only client-visible events.

## Test plan
- Unit: event filtering by visibility and company.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: `getPortalActivity` (src/server/portal/read.ts, registered with a probe in registry.ts), the whitelist builder `portalActivity` (serialise.ts), the data source `activity.portalFeed` (src/server/data/index.ts), pure helpers in src/lib/portal-activity.ts, and the Activity page (page.tsx, feed.tsx, actions.ts, loading state, CSS). "Coming soon" removed.
- Whitelist: task shared, version shared, status changed (client wording; internal-review churn and creation dropped), approved / changes requested (decider named, viewer "You"), Shared comment. Status changes are cut to the periods the task was Shared; the log starts at the first sharing. Versions, decisions and comments are inherently client records and are not cut by those periods (app and database clocks may differ by a moment).
- Paging: whole feed is built and sliced by an opaque cursor (ms:rank:uuid), 50 per page; fine at MVP volume, revisit if a company has thousands of events.
- Tests: tests/unit/portal-activity.test.ts, tests/integration/portal-activity.test.ts (leak test, cursor probes, registry), e2e/portal-activity.spec.ts (all 9 mockup states, both criteria), e2e/client-users.spec.ts updated. Screenshots e2e/__screenshots__/S39-*.

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.

## Visual check (2026-12-10)
Passed, no blockers. Minor: loading state lacks the lead paragraph and its skeleton rows are shorter than the mockup; empty card is wider on desktop (880 vs ~560px); desktop load-more error panel narrower than the mockup; "Changes requested" names the decider (delegated decision) where the sheet did not. The internal-left-out screenshots were not opened by the reviewer.
