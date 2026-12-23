# Putting Open Task online (E11 S94)

One free server on Oracle Cloud runs everything: HTTPS (Caddy), the app, its
once-a-minute jobs and the database. The files here work on any Linux server with
Docker, so moving to a paid host later means repeating part 3 there.

**Before real people use it**, three things are still missing:

- No email is sent until you do part 6, so nobody can sign in by themselves. Part 5
  shows how you can sign in to try it.
- There is no backup until S95. Do not put in data you cannot lose.
- The terms and the privacy notice are placeholders (S135).

## 1. Create the server (in your Oracle account)

1. Sign up at <https://www.oracle.com/cloud/free/>. It asks for a card to check who
   you are. **Choose the home region carefully: it cannot be changed, and free
   servers only run there.** India West (Mumbai) or India South (Hyderabad) keeps
   the data in India.
2. Compute > Instances > Create instance:
   - Image: Canonical Ubuntu 24.04.
   - Shape: Ampere, `VM.Standard.A1.Flex`, 2 OCPUs and 12 GB, marked
     "Always Free-eligible". Oracle has lowered this limit before, so check that
     mark and not only these numbers.
   - Networking: create a new network with a public subnet, and assign a public
     IPv4 address.
   - SSH keys: let it generate a pair, and save the private key.
   - Boot volume: 100 GB (the free limit is 200 GB for all disks together).
3. "Out of host capacity" means that Oracle has no free server left in that region
   today. Try again later or with 1 OCPU and 6 GB.
4. Networking > your network > its security list > Add ingress rules, both from
   source `0.0.0.0/0` over TCP: port 80 and port 443. Leave out 3000 and 5432.
5. Networking > Reserved public IPs: give the server a reserved address, so that it
   stays the same.

## 2. Give it a name

HTTPS needs a name. Point an `A` record at the server's address:

- With your own domain: for example `tasks.example.com`, at your domain's provider.
  Part 6 needs your own domain anyway: email can only be sent from a domain whose
  DNS records you can change.
- For free: <https://www.duckdns.org> gives a name such as `my-studio.duckdns.org`.
  The site works with it, but email cannot be sent from it.

People's links and sign-ins belong to the name. Changing it later signs everyone out
and breaks links that were already sent.

## 3. Install

From your computer, `ssh -i <private key> ubuntu@<address>`. Then on the server:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y git docker.io docker-compose-v2 docker-buildx
sudo usermod -aG docker ubuntu
exit
```

Connect again, so that the last line takes effect:

```bash
git clone https://github.com/adityapandey7/open-task.git
cd open-task
bash deploy/init-env.sh tasks.example.com
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml ps
```

The first build takes several minutes. In the end `app` and `postgres` are
"healthy", and `caddy` and `jobs` are running.

`init-env.sh` makes `deploy/.env` with new random secrets. Copy that file into your
password manager. Never commit it or send it to anyone. Without it, sign-ins and
approval links stop working.

## 4. Check it

From your own computer, not from the server:

```bash
node scripts/check-deployment.mjs tasks.example.com
```

All five lines must say `ok`. If the first ones fail, look at the security list
(part 1, step 4), the DNS record, and `docker compose -f deploy/compose.yml logs caddy`.
Oracle's Ubuntu also has a firewall of its own; `sudo systemctl restart docker` puts
Docker's rules for ports 80 and 443 in front of it again.

Encryption at rest, for S94:

| What | Where it is | Encrypted |
|---|---|---|
| Database | Docker volume on the boot volume | Always: Oracle encrypts every boot volume with AES-256, and this cannot be turned off |
| Uploaded files | The same boot volume | The same |
| Backups | Not made yet (S95) | Oracle encrypts volume backups and Object Storage in the same way; check it again in S95 |

See it for yourself: Compute > your instance > Boot volume shows its encryption key,
"Oracle-managed key". Oracle's description is at
<https://docs.oracle.com/en-us/iaas/Content/Block/Concepts/blockvolumeencryption.htm>.
On another host, check this before you put in data: not every host encrypts the
server's own disk.

## 5. Sign in before email works

Only for your own address, to try the site. Open `https://<domain>/sign-up`, send the
form, then read the link on the server:

```bash
docker compose -f deploy/compose.yml exec postgres psql -U opentask -d opentask -tAc \
  "SELECT body FROM outbound_emails WHERE \"to\" = 'you@example.com' ORDER BY created_at DESC LIMIT 1"
```

Later sign-ins work the same way, from `/sign-in`.

## 6. Send real email (E11 S96)

Through Resend. Its free plan allows 100 emails a day and 3,000 a month, received
ones included (<https://resend.com/docs/knowledge-base/account-quotas-and-limits>).
When a day's 100 are used, sign-in links fail too until 00:00 UTC, so watch
its Usage page as the team grows. Resend keeps its records of your email in the
United States, whichever region you choose; the privacy notice (S135) must say so.

**Try it first, without a domain.** This works on your own computer too, with the
same settings in `.env`:

1. Sign up at <https://resend.com> yourself, and make an API key with **Sending
   access** only. It is shown once: put it in your password manager.
2. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY=<the key>` and
   `EMAIL_FROM="Open Task <onboarding@resend.dev>"`, and start the app again.
3. Ask for a sign-in link for **the address of your Resend account**. Resend sends
   from that address to nobody else, and refuses every other email.

**For everyone**, you need a domain you own:

1. Resend > Domains > Add domain. Use a part of your domain only for this, for
   example `mail.example.com`, and the region nearest to your team. Leave click and
   open tracking off: click tracking would rewrite the sign-in links.
2. Add the DNS records it shows at your domain's provider, exactly as shown, and wait
   until the domain says "Verified". This often takes 15 minutes, at most 72 hours.
3. Add one more TXT record, so that mail services trust the domain: name
   `_dmarc.example.com`, value `v=DMARC1; p=none;`.
4. Resend > Webhooks > Add: address `https://<domain>/api/email-events`, events
   `email.bounced`, `email.failed` and `email.suppressed`. Copy its signing secret.
5. On the server, `nano deploy/.env` and add these lines:

   ```bash
   EMAIL_PROVIDER=resend
   RESEND_API_KEY=re_...
   EMAIL_FROM="Open Task <tasks@mail.example.com>"
   RESEND_WEBHOOK_SECRET=whsec_...
   ```

   Then `docker compose -f deploy/compose.yml up -d`, and copy the file into your
   password manager again.

**Check it:**

1. Ask for a sign-in link for your own address. It arrives, not in the spam folder,
   and the link signs you in.
2. Send the sign-up form with the address `bounced@resend.dev`, which Resend keeps for
   this. Within a minute this says `FAILED` and "Bounced":

   ```bash
   docker compose -f deploy/compose.yml exec postgres psql -U opentask -d opentask -c \
     "SELECT created_at, status, attempts, last_error FROM outbound_emails ORDER BY created_at DESC LIMIT 5"
   ```

An email that was refused or did not arrive is `FAILED` there with the reason. The log
has a line for each: `event=email-not-sent` (with Resend's code, such as
`daily_quota_exceeded`) or `event=email-not-delivered`. For an approval request the
team also sees it on the task, with Retry.

Until S97 the app cannot receive email, so notifications do not ask for a reply.

## Looking after it

- **New version:** `git pull && docker compose -f deploy/compose.yml up -d --build`.
  Changes to the database are applied before the new app starts. The site is away
  for some seconds.
- **What went wrong:** `docker compose -f deploy/compose.yml logs --since 1h app jobs`.
- **Security updates:** Ubuntu installs its own each day. Once a month:
  `sudo apt full-upgrade -y`, then
  `docker compose -f deploy/compose.yml build --pull && docker compose -f deploy/compose.yml pull postgres caddy && docker compose -f deploy/compose.yml up -d`,
  then restart the server if it asks to. Everything starts again by itself.
- **Old builds fill the disk:** `docker image prune -f && docker builder prune -f`.
- **Never** run `docker compose down -v`: `-v` deletes the database and every file.
- **An idle free server can be taken away.** Oracle may reclaim a free server whose
  processor, memory and network were all hardly used (under 20%) for 7 days, and a
  small team may well stay under that. It warns by email first. Changing the account
  to Pay As You Go is what its warning suggests; I found no promise from Oracle that
  it is enough. People report a card charge of about 93 euros when changing, and
  anything above the free limits is then paid for, so set a budget alert. This is the
  main reason to have the backups of S95, kept outside the server.
