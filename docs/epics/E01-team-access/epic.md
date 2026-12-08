---
id: E01
slug: team-access
title: Team access
status: in-progress   # ready | in-progress | done
---

## Outcome
An agency creates its workspace and the team signs in with the right roles.

## Scope
- One workspace = one agency or business; multi-industry, agencies and service businesses of 5-100 people, India first
- Workspace-scoped data access with tenant isolation (handled by the team itself)
- Roles and permissions (table below)
- Auth.js sign-in (user decision on Auth.js), email behind an adapter with a fake provider
- Responsive app shell, team and guest invitations

### Role table
| Capability | Owner/Admin | Manager | Member | Client | Guest |
|---|---|---|---|---|---|
| See clients/projects/tasks | All | Assigned clients | Assigned tasks | Own company's shared items | Assigned tasks only |
| Create/assign tasks | Yes | Yes | Own tasks | Requests only (V2) | No |
| Edit status/dates | Yes | Yes | Own | No | Own |
| Approve/request changes | Yes | Yes | No | Yes (shared items) | No |
| See internal comments | Yes | Yes | Yes | No | See assumption below |
| Manage users/settings | Yes | No | No | No | No |
| Invite client users | Yes | Yes | No | Own company users | No |

## Out of scope
- Custom roles (later)
- Billing and plan limits (user decision: none in MVP)
- Time logs and workload (V2)

## Stories
- S05 — Workspace-scoped data access and isolation tests (no UI, M)
- S06 — Role permission policy (no UI, M)
- S07 — Email adapter with fake provider (no UI, S)
- S08 — Sign in and sign out (UI, M)
- S09 — Create a workspace (UI, S)
- S10 — Responsive app shell with role-aware navigation (UI, S)
- S11 — Invite and manage team members and guests (UI, M)

## Assumptions (defaults chosen during drafting, not user decisions)
- Email sign-in link for team and clients (shown to the user).
- Self-serve workspace creation (not yet shown to the user).
- One workspace per user account (not yet shown to the user).
- Guest does not see Internal comments (not yet shown to the user).
- Isolation is enforced in the application layer (not yet shown to the user).
- The "Owner/Admin" role is labelled "Admin" so it is not confused with a task owner (not yet shown to the user).

## Open questions
- Is Guest an internal role? Can a Guest comment or attach files?
- Real sign-in email needs S96 (accounts required, in E11). The order was kept as drafted, so until then sign-in works only with the fake provider.
