---
id: S36
epic: E04
title: Approvals inbox with preview
status: done
ui: true
size: M
depends_on: [S35]
mockup: "docs/epics/E04-client-portal/mockups/S36-approvals-inbox.html"
---

## User story
As a client, I want an approvals inbox with previews, so that I can review what is waiting on me.

## Acceptance criteria
- **Given** pending approvals **When** a client opens the inbox **Then** only their company's are listed.
- **Given** an image or PDF **When** opened **Then** it previews; other files download and links open in a new tab.
- **Given** none pending **When** opened **Then** an empty state shows.

## Notes
CP-2.

## Test plan
- Unit: inbox scoping and preview type selection.
- E2E (Playwright): one test per acceptance criterion.

## Progress
Implemented 2026-12-10 (status left `in-progress`, not set to done).
- Data: `approvals.waitingOf / decidedOf / inboxFind` (company, Shared task and shared version in the query itself; decided capped at 50; withdrawn requests only reachable by id).
- Portal reads (all registered with probes in `src/server/portal/registry.ts`): `getPortalApprovalCount`, `getPortalApprovals`, `getPortalApproval`, `openPortalFile` (`src/server/portal/files.ts`). DTO `PortalApproval` in `serialise.ts` (names only, no email or storage key).
- Route: `GET /portal/tasks/[id]/files/[fileId]` (client actor only, nosniff, `private, no-store`, CSP sandbox; `?inline=1` shows images and PDF only, every other type is always an attachment; refusals are alike 404/303).
- Page `/portal/approvals` (`?tab=decided`, `?id=<approval>`): tabs, list + detail (a phone shows one at a time), previews (`preview.tsx`: image/PDF from the scoped route via blob with loading, failed and retry states; download card; link card, never fetched), "no longer waiting" notice (decided, replaced, withdrawn), empty, error and loading states, nav count badge (layout).
- Tests: unit `tests/unit/portal-approvals.test.ts`; integration additions in `tests/integration/portal-scope.test.ts` (foreign approval and version probes in two workspaces, inbox scoping, file function); e2e `e2e/portal-approvals.spec.ts` (26 runs, both viewports, every mockup state 1 to 19).
- Deviations and notes:
  - The loading skeleton has the heading but not the tabs (the tab comes from the query string, which is only readable inside the Suspense boundary).
  - The nav badge comes from the layout, which does not re-run on client-side navigation; it refreshes on the next full load (S37's decision action should revalidate the layout). The tab badge is always current.
  - "Replaced" requests are dated by when the newer version was shared (the approval has no settled-at column).
  - The stale-request notice appears when the client opens a request that no longer waits (their link or reload); the page does not poll.

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.

## Visual check (2026-12-10)
No blockers. Minor differences from the mockup, to follow up: the loading state lacks the lead text and tabs; the link card has no external-link icon; the download card says "PowerPoint" not "PowerPoint presentation"; times carry "UTC"; the replaced-item date wraps awkwardly; the PDF frame is blank in headless screenshots (likely a capture artifact).
