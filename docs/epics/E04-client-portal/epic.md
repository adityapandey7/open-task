---
id: E04
slug: client-portal
title: Client portal
status: ready   # ready | in-progress | done
---

## Outcome
Clients see their shared work and approve it.

## Scope
- CP-1 client login, own company's shared items only; CP-9 multiple users per client company
- CP-2 approvals inbox with preview of file, link or screenshot
- CP-4 deliverable version history with approval record (who, when)
- Portal Home (in progress, awaiting approval, completed this month), Projects (shared items), Activity log
- Approval flow: "Send to client" with deliverable; Approve / Request changes / Comment
- Client users belong to one client company and never see other clients, internal items, costs or workload; covered by automated tests

### User decision
- Client approval moves the task to Completed by default, configurable per workspace (S37).

## Out of scope
- Reports and Requests (V2); clients cannot create tasks in MVP
- Screenshot markup (V2)
- Removing client users (no story; see open questions)
- Approval emails, WhatsApp and magic links (E05)

## Stories
- S30 — Invite client users and client sign-in (UI, M)
- S31 — Client data scope and cross-client tests (no UI, M)
- S32 — Client users invite colleagues (UI, S)
- S33 — Portal Projects and shared task view (UI, M)
- S34 — Deliverable version history (UI, S)
- S35 — Send to client for approval (UI, M)
- S36 — Approvals inbox with preview (UI, M)
- S37 — Approve, request changes, comment (UI, M)
- S38 — Portal Home (UI, S)
- S39 — Portal Activity log (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions)
- Clients cannot create tasks, because Requests are V2 (shown to the user).
- Email sign-in link for clients (shown to the user).
- Portal Projects is a list only, with no timeline (not yet shown to the user).
- Link deliverables are not fetched or previewed by the server (not yet shown to the user).

## Open questions
- Can any client user invite colleagues, or only a designated client admin?
- Who removes client users? No story covers removal.
- CP-5 to CP-8 are absent from the requirements. Are they V2 or left out by mistake?
