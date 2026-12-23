---
id: S94
epic: E11
title: '[ACCOUNTS] Encrypted production deployment'
status: in-progress
ui: false
size: M
depends_on: [S04]
mockup: ""
---

## User story
As an agency, I want an encrypted production environment, so that my data is protected in transit and at rest.

## Acceptance criteria
- **Given** production **When** accessed over HTTP **Then** it redirects to HTTPS.
- **Given** database, file storage and backups **When** configuration is checked **Then** encryption at rest is on.
- **Given** secrets **When** the repository is scanned **Then** none are present.

## Notes
NEEDS ACCOUNTS: hosting, database, file storage, domain. Hosting must be free (the user, 2026-12-23): Oracle Cloud Always Free, first choice Mumbai (my pick). Backups are set up in S95, so recheck backup encryption there.

Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app (S101), and check it on the deployed app: until then the limit per network address is off.

## Test plan
- Unit: secret scan.
- E2E (Playwright): redirect check against the deployed environment.

## Progress (2026-12-23)
Everything that needs no account is built. The story stays `in-progress` until the server exists and is checked.

Built: `Dockerfile`, `.dockerignore`, `deploy/` (compose file, Caddyfile, secrets script, jobs runner, guide), `scripts/check-deployment.mjs`, `tests/unit/secret-scan.test.ts`, and a Deployment workflow that builds and starts it all on GitHub on the free server's processor type (arm64).

| Criterion | State |
|---|---|
| HTTP redirects to HTTPS | Works on this computer with the real Caddyfile. Not checked on a server: there is none yet. |
| Encryption at rest | Oracle documents AES-256 on every boot volume, and it cannot be turned off. To be seen in the console once the server exists. Backups: S95. |
| No secrets in the repository | Done. The unit test scans every file; a one-off scan of the whole git history for the same key formats found none. |

Checked on this computer, with the production build (made from only the files the image gets, without a database) on an empty database, behind Caddy:
- All migrations apply. Sign-up through a link works over https, with a secure, http-only session cookie and no browser errors.
- With `TRUSTED_PROXY_HOPS=1` the caller's real network is counted and a made-up `X-Forwarded-For` is ignored.
- The jobs runner works, and is refused with a wrong secret.
- `check-deployment.mjs`: four of five checks passed. The fifth reported port 5432, which is a separate PostgreSQL installed on this computer.

Checked on GitHub (Deployment workflow on `bc8362b`, arm64): the complete image build and `docker compose up`, all five checks of `check-deployment.mjs`, writing to the file volume, and a run of the jobs. It could not be run here, where Docker has too little memory.

Not checked:
- Anything on Oracle itself. The guide's console steps come from its documentation and were not tried.

Deviation: the redirect check is a script and not a Playwright test, so that it can be run against any domain without the test setup.

To finish: the user creates the server and name (`deploy/README.md`, parts 1 to 3), then run `node scripts/check-deployment.mjs <domain>` and look at the volume's encryption.
