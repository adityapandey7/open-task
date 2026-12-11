---
id: S53
epic: E06
title: Share saved views with the team
status: done
ui: true
size: S
depends_on: [S52]
mockup: docs/epics/E06-workspace-dashboard/mockups/S53-share-views.html
---

## User story
As a Manager, I want to share a view, so that the team looks at work the same way.

## Acceptance criteria
- **Given** a saved view **When** shared with the team **Then** permitted internal users can open it.
- **Given** a recipient with narrower access **When** opening it **Then** they see only their own permitted tasks.
- **Given** a Client **When** requesting it **Then** it is denied.

## Notes
WD-2.

## Progress
- Built (no migration): sharing on `SavedView.shared`. Data layer: `ownerName` on records, `listShared`, `shared` on create/update. Server (`src/server/work/saved-views.ts`): `shareView`, `unshareView`, `saveView(..., share)`, `saveCopy` for shared views, list returns own views then others' shared ones, items carry `mine`, `canChange`, `canShare`, `canUnshare`, `ownerName`. `mayShareViews` (Admin, Manager) in `src/lib/saved-views.ts`. UI (`_components/saved-views.tsx`): Share checkbox and "Save and share" in the Save dialog (a plain line for Member/Guest), "Shared with the team" section, Personal/Shared badges, Share with team / Stop sharing confirmations, Save a copy, strip for shared views (Shared by X, no Update view for non-creators, "Save as my own view"), "Delete for everyone", neutral empty state, "That view is not available. It may have been deleted or is no longer shared." The strip's "changed" test uses the address before the viewer's permissions drop unusable values (`asked` prop).
- Tests: unit (`saved-views.test.ts`), integration (`saved-views.test.ts` S53 blocks: roles, scoping per viewer, workspaces, Admin delete, copies, deactivated creator, CLIENT), `portal-scope.test.ts` probes with a real shared view, e2e `e2e/share-views.spec.ts` (9 tests; with saved-views.spec 132 passed at `--repeat-each=3`, both projects). `npm run verify` exit 0 (1920 Vitest, 909 Playwright).
- Deviations: mockup state 14 (shared section loading/error/empty) is the single menu list state; the mockup's toast is the S52 inline status line; Admin on someone else's view sees Rename and Delete only (no Save a copy); a Guest cannot use client ids so a shared client-filtered view is empty for her; states with no e2e: share failure (state 4 error), long-name delete.

## Test plan
- Unit: results scoped to the viewer, not the creator.
- E2E (Playwright): one test per acceptance criterion.
