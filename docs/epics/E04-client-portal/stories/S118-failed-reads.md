---
id: S118
epic: E04
title: Test the failed-read states and load the post-approval setting on its own
status: done
ui: true
size: S
depends_on: [S37]
mockup: "docs/epics/E04-client-portal/mockups/S37-approval-decision.html"
---

## User story
As a client or an Admin, I want a page that could not read something to say so and offer another try, so that I never decide on half a page.

## Acceptance criteria
- **Given** the client's decision page cannot read the request **When** it opens **Then** mockup state 6 is shown, and Try again loads it.
- **Given** the statuses page cannot read the post-approval setting **When** it opens **Then** mockup state 42 is shown for the setting only, and Try again loads it.
- **Given** the setting is still loading **When** the statuses page opens **Then** mockup state 41 is shown: the list is there and only the setting has a skeleton.
- **Given** the setting is not known (loading or failed) **When** the list is shown **Then** Remove is not offered on any status whose removal the setting could forbid, and the server still refuses it.

## Notes
- States 6 and 42 were built in S37 and never exercised, because a test needs a failing read on the server.
- State 41 was left out in S37 on purpose: the Remove lock and the "After client approval" tag come from the same value, so a list without it would offer Remove on the locked status. The last criterion is what makes the separate load safe.
- A test can make one read fail with a trigger or a revoked right on its own rows, as `e2e/sign-up.spec.ts` does for creation. No switch for tests in the app's code.

## Test plan
- Integration: removing the locked status is refused whatever the page showed.
- E2E (Playwright): one per criterion, both widths.

## Outcome
Built:
- State 6: the decision panel says that the request could not be loaded, and Try again loads it. The test puts an unreadable date in its own approval row.
- The post-approval setting is read on its own, after the page: state 41 (skeleton for the setting only) and state 42 (message and Try again for the setting only), with the list usable in both.
- While the setting is not known, no status offers Remove: the buttons are disabled and their title says why.
- An integration test makes the read of the setting fail: the list still loads, and the server removes no status, neither the locked one nor another.

Accepted:
- State 6 has the heading "Your decision". The mockup names the version, which is not known when the read failed.
- States 41 and 42: the mockup leaves some Remove buttons enabled and shows the "After client approval" tag. Both come from the value that is missing, so the last criterion wins.
- State 42 is drawn in the browser by failing the page's call, not a database read: the setting is a column of the workspace, so no failing read can be limited to it. The failing read itself is covered by the integration test.
