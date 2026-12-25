---
id: S151
epic: E11
title: Quick add folds away on a phone
status: done
ui: true
size: S
depends_on: [S29]
mockup: docs/epics/E11-launch-readiness/mockups/S151-quick-add-phone.html
---

## User story
As a team member on a phone, I want Quick add out of the way until I need it, so that the page I opened is in view.

## Acceptance criteria
- **Given** a screen 760px wide or less **When** a signed-in page opens **Then** Quick add is one button, "Quick add", and the box is hidden.
- **Given** the button **When** pressed **Then** the box opens with the cursor in the text field.
- **Given** the open box **When** "Close Quick add" or Escape is used **Then** it closes, what was typed is kept, and focus goes back to the button.
- **Given** a task was created **Then** the box closes, the confirmation shows above the button, and focus goes to the button.
- **Given** an error **Then** the box stays open.
- **Given** a wider screen **Then** nothing changes: no button, no close control.

## Notes
- The first full verify failed one test: `invite-team.spec.ts` "a failed step gives the focus back to the button" expected Tab to reach the Quick add text box first. On a narrow screen the first control is now the "Quick add" button; the test says so.
- Mockup approved by the user on 2026-12-25.
- Escape and the focus on closing are not drawn in the mockup. Also not drawn: moving to another page folds the box again (what was typed is kept).
- Screenshots opened against the mockup: `S151-mobile-closed`, `S151-mobile-open`, `S151-mobile-created`, `S29-mobile-success`, `S29-desktop-default`. Not opened: `S151-mobile-nothing-typed` and the other S29 states, whose markup is unchanged inside the box.

## Checked
The second `npm run verify` passed: 4,358 unit and integration, 1,978 e2e (4 skipped), 11 timing and 5 performance tests.
