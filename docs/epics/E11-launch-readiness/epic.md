---
id: E11
slug: launch-readiness
title: Launch readiness
status: in-progress   # ready | in-progress | done
---

## Outcome
The product is safe and operable for real customers.

## Scope
- Tenant isolation and role checks on every request, verified across the product
- Encryption in transit and at rest
- India DPDP Act and GDPR features
- Daily backups with 30-day retention
- Export of all workspace data
- Real email (outbound and inbound) and WhatsApp providers

## Out of scope
- Billing and plan limits
- Languages other than English
- Mobile apps and push
- Success-target measurement (no story)

## Stories
- S90 — Access control and isolation sweep (no UI, M)
- S91 — Export all workspace data (UI, M)
- S92 — Privacy notice and consent records (UI, S)
- S93 — Personal data requests and erasure (UI, M)
- S94 — [ACCOUNTS] Encrypted production deployment (no UI, M)
- S95 — [ACCOUNTS] Daily backups with 30-day retention (no UI, S)
- S96 — [ACCOUNTS] Real outbound email provider (no UI, S)
- S97 — [ACCOUNTS] Real inbound email provider (no UI, M)
- S98 — [ACCOUNTS] Real WhatsApp provider (no UI, M)

## Accounts needed before these stories can be completed
- S94: hosting, database, file storage, domain
- S95: hosting/backup storage
- S96: email provider, sending domain
- S97: inbound email service, DNS
- S98: WhatsApp Business account, number, message templates

The product cannot launch without S94-S98. The order was kept as drafted (S94 and S96 are not pulled forward), so until then email sign-in and messages work only with fake providers.

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user)
- Admin handles personal data access and erasure requests.

## Open questions
- Whether to pay for WhatsApp. (WhatsApp: Meta's Cloud API, paid for each message; see S98. Hosting: free, on Oracle Cloud, first choice Mumbai; see S94. Outbound email: Resend, free plan; see S96. Inbound email: the same; see S97. Backups: Backblaze B2, first 10 GB free; see S95.)
- Retention periods, erasure rules, breach process, and who does the DPDP/GDPR legal review. These stories alone do not establish legal compliance.
- WhatsApp template and opt-in rules must be checked against the chosen provider before S98.
