---
id: S101
epic: E01
title: Rate limit sign-in and sign-up email requests and add security headers
status: done
ui: false
size: S
depends_on: [S08, S09, S11]
mockup: ""
---

## User story
As the owner of the product, I want limits on emails anyone can trigger and standard browser protections, so that real email (S96) can be switched on without the forms being used to flood people.

## Acceptance criteria
- **Given** one address **When** a sign-in (or sign-up) link is asked for a sixth time within 15 minutes **Then** the page answers as usual and no more email is sent.
- **Given** a known or an unknown address **When** a limit is reached **Then** the answer is the same, so it does not tell who has an account.
- **Given** a trusted proxy is configured **When** one network asks more than 60 times in 15 minutes **Then** further requests are refused, and a forged header does not avoid it.
- **Given** more than 300 sign-up requests in an hour **When** another arrives **Then** it is refused; sign-in still works.
- **Given** a workspace over 100 invitation emails an hour, or an address over 10 **When** another is sent or resent **Then** the invitation is saved and shown as not sent, with Resend.
- **Given** any page, API answer or error page **When** it is served **Then** it carries a content security policy, framing, sniffing, referrer, permissions and HTTPS-only headers.

## Notes
- The numbers are assumptions (`src/lib/rate-limits.ts`), not user decisions.
- The per-address window equals a link's lifetime, and links do not cancel each other, so someone over the limit still has working links.
- Counts are in Postgres (`rate_limits`) under a keyed hash: no address or IP is stored. The daily job of S103 removes rows a day after their window.
- `TRUSTED_PROXY_HOPS` is unset by default, so the network limit is **off** until S94 sets it: without a known proxy the caller can write any address in the header.
- A refusal reuses the existing "We could not send the link" message, which blames our side and says to try again in a minute. A message of its own would be a UI story.
- `script-src` allows inline scripts, because Next's start-up data is inline and pages are partly prerendered. So the policy blocks other sites' scripts and frames, but not an injected inline script.
- Someone who asks to sign in while only invited gets their invitations again under the sign-in limit, not the invitation limits.

## Test plan
- Unit: the caller's network from the header, the policy text.
- Integration: each limit, concurrent requests, invitations.
- E2E: headers on each kind of answer, no violations on a page, the sixth request.
