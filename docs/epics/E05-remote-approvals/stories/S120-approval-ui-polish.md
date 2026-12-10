---
id: S120
epic: E05
title: Polish small differences from the mockups on the approval link page and the sent list
status: draft
ui: true
size: S
depends_on: [S42, S44]
mockup: ""
---

## User story
As a client or staff member, I want the approval screens to match what was approved, so that they look the same everywhere.

## Acceptance criteria
- **Given** a phone-width approval link page **When** a request is pending **Then** Approve, Request changes and Add comment are stacked full width, as in the S44 mockup.
- **Given** a preview that failed to load **When** shown **Then** "Download PDF" uses the secondary button style.
- **Given** an already-decided page **When** shown on desktop **Then** the "Version decided" facts have no extra box and the value stays on one line.
- **Given** the S42 sent list on desktop **When** shown **Then** each person is one row with name, Email and WhatsApp columns, as in the S42 mockup (today the status labels stack under the name).
- **Given** a changes-requested confirmation **When** shown **Then** focus moves to it and shows a focus ring.

## Notes
Found by visual QA of S42 and S44 on 2026-12-11; none were blockers. Also confirm in a headed browser that a PDF preview renders on /approve/<token> (headless Chromium showed a blank frame), and add screenshots for the S44 states that have none (loading, request-changes saving and failed, comment posting, image preview).

## Test plan
- E2E (Playwright): one per criterion; screenshot review.
- S46 visual QA nits (none blocking): the Client approval panel's "Sent by" has no date (mockup: "Arjun Mehta, Wed 9 Dec"); the decided panel's left edge is green where the mockup uses grey; the Replaced panel omits the mockup's "Version N has its own reminder, due ..." sentence; the admin-alert History row omits "No Manager is assigned to ..."; several History-row states (deactivated, nobody-left, admin-alert, replaced, withdrawn, decided, gave-up) have screenshots of the Comments tab, not History, so they were never viewed.
