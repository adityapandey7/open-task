---
id: E09
slug: onboarding-data
title: Onboarding and data
status: in-progress   # ready | in-progress | done
---

## Outcome
Agencies start from a template, import their existing work and export views.

## Scope
- TM-8 industry templates (projects, statuses, fields, SOP checklists)
- Launch templates: Marketing agency and Design/Development agency (user decision)
- TM-7 import from Excel, CSV and Google Sheets with column mapping
- WD-7 export a view to Excel, CSV, PDF

### User decision
- Applying a template that has custom fields turns Advanced mode on and tells the Admin (S70, S71).

## Out of scope
- Other industry templates
- Full workspace export (S91 in E11)
- Measuring success targets (no story)

## Stories
- S70 — Template engine (no UI, M)
- S71 — Pick a template during setup (UI, M)
- S72 — Marketing agency template (UI, S)
- S73 — Design/Development agency template (UI, S)
- S74 — Upload CSV or Excel for import (UI, M)
- S75 — Map columns and preview (UI, M)
- S76 — Run import with error report (UI, M)
- S77 — Import from Google Sheets (UI, S)
- S78 — Export view to CSV and Excel (UI, S)
- S79 — Export view to PDF (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user)
- Google Sheets import uses a link-shared sheet, with no Google account connection.
- Only Admins and Managers can import.

## Open questions
- **Blocker for S72 and S73:** the contents of the two launch templates (projects, statuses, fields, SOP checklists) are not defined.
- Success target "first project created in under 10 minutes" is not timed by any story. In-product measurement for the success targets (also: 70% approvals in portal, median approval under 48h, 80% of tasks updated within 7 days) has no story. Is it wanted?
