---
id: S102
epic: E01
title: Terms and privacy consent on sign-up
status: done
ui: true
size: S
depends_on: [S09, S92]
mockup: "docs/epics/E01-team-access/mockups/S102-sign-up-consent.html"
---

## User story
As the owner of the product, I want whoever creates a workspace to agree to the Terms of use first, so that there is a record of the agreement for every business.

## Acceptance criteria
- **Given** the sign-up form **When** it opens **Then** it has an unticked box "I agree to the Terms of use for my business.", with links to the Terms and to the Privacy notice that work without signing in and open in a new tab.
- **Given** the box is not ticked, or the Terms changed since the page was opened **When** the form is sent **Then** the box says what to do, together with any other field errors, and nothing is sent or stored. The server checks this for itself.
- **Given** the box is ticked **When** the emailed link is used **Then** the new Admin's consent history holds one record: Terms, accepted, the version, and when the form was sent.

## Notes
- Mockup approved under the standing delegation (2026-12-22), not reviewed by the user. Opened: default and sending (desktop), unticked, changed and terms (mobile). The other seven pictures were not opened.
- The Terms text (`src/lib/terms.ts`) is a labelled PLACEHOLDER. It needs a lawyer before real users, like the privacy notice (S135).
- Only the person who creates the workspace agrees, for their business. Invited people and Clients do not. An assumption, not a user decision.
- The privacy notice is still accepted on its own at the first sign-in (S92), so the form only links to it.
- The version is kept on `sign_up_requests.terms_version` until the link is used. Migration `20261228100000_terms_consent`. A link requested before it still works and records nothing.
- Not covered: asking existing Admins to agree when the Terms change.

## Test plan
- Unit: the box's check, the action's refusal.
- Integration: the record, once, with the form's time; a request without a version; the database's check.
- E2E (Playwright): each criterion, both widths.
