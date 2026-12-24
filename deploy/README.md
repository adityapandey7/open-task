# Putting Open Task online (E11 S94)

One free server on Oracle Cloud runs everything: HTTPS (Caddy), the app, its
once-a-minute jobs and the database. The files here work on any Linux server with
Docker, so moving to a paid host later means repeating part 3 there.

**Before real people use it**, three things are still missing:

- No email is sent until you do part 6, so nobody can sign in by themselves. Part 5
  shows how you can sign in to try it.
- No backup is made until you do part 7. Do not put in data you cannot lose.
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
"healthy", and `caddy` and `jobs` are running. `backup` becomes "unhealthy" after some
minutes, and stays so until part 7 is done.

`init-env.sh` makes `deploy/.env` with new random secrets. Copy that file into your
password manager. Never commit it or send it to anyone. Without it, sign-ins and
approval links stop working, and **no backup can ever be read**.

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
| Backups | Backblaze (part 7) | Always: they are encrypted on the server, before they are sent, with `BACKUP_PASSWORD`. Backblaze cannot read them |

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

Until you do part 8, the app cannot receive email, so notifications do not ask for a
reply.

## 7. Make backups (E11 S95)

Every night at 02:30 in India, the `backup` service copies the database and all
uploaded files to Backblaze B2, and removes copies older than 30 days. Only what
changed is sent, so 30 days take little more room than one. Backblaze is another
company than Oracle on purpose: people report free Oracle accounts that were closed
without a warning, and then everything in them is gone.

The first 10 GB are free (<https://www.backblaze.com/cloud-storage/pricing>). When
they are full, backups fail until you add a card there; more costs about 7 dollars
a month for each 1,000 GB.

1. Sign up at <https://www.backblaze.com/sign-up/cloud-storage> yourself. The region is
   chosen here and cannot be changed. There is none in India; EU Central is a good
   choice for the privacy laws. The privacy notice (S135) must name Backblaze.
2. Buckets > Create a Bucket: a name of your own, files **Private**, Object Lock
   **Disabled**.
3. On that bucket, Lifecycle Settings > **Keep only the last version of the file**.
   Without this, Backblaze keeps everything that we remove: the 30 days would not be
   true, and the free room would fill up.
4. Application Keys > Add a New Application Key: only for that bucket, **Read and
   Write**, and tick "Allow List All Bucket Names". The key is shown once.
5. On the server, `nano deploy/.env` and add these lines. The address is the
   "Endpoint" shown with the bucket; `BACKUP_PASSWORD` is there already:

   ```bash
   BACKUP_REPOSITORY=s3:https://s3.eu-central-003.backblazeb2.com/<bucket name>
   BACKUP_KEY_ID=...
   BACKUP_KEY=...
   ```

   Then `docker compose -f deploy/compose.yml up -d --build`, and copy the file into
   your password manager again. **That copy is the only way to read the backups when
   the server is gone.**

**Check it.** The first backup starts at once if anybody has signed up. After some
minutes `docker compose -f deploy/compose.yml ps` says that `backup` is "healthy": there
is a backup from the last 27 hours. Then try to restore it:

```bash
docker compose -f deploy/compose.yml exec backup backup drill
```

This restores the newest backup into a throwaway database beside the real one, compares
every file, says what it found and cleans up. Do this once a month, and look at `ps`
once a week: nothing sends you a message when backups stop. The reason is then in
`docker compose -f deploy/compose.yml logs --since 48h backup`.

`backup list` in place of `backup drill` shows all backups, and `backup run` makes one now.

**When the server is lost:** do parts 1 to 3 on a new one, with two changes. Do not run
`init-env.sh`: put the `deploy/.env` from your password manager there. And restore
before you start the rest:

```bash
docker compose -f deploy/compose.yml up -d --build --wait postgres
docker compose -f deploy/compose.yml run --rm --build backup restore
docker compose -f deploy/compose.yml up -d --build
```

Point the name (part 2) to the new address. What people did after the last backup is
lost: at most a day.

**To go back to an earlier day** on the same server, for example after a big mistake.
Everything that people did since then is lost for everyone. The second line first keeps
the present state as one more backup, and the third shows the number (ID) of each:

```bash
docker compose -f deploy/compose.yml stop app jobs backup
docker compose -f deploy/compose.yml run --rm backup run
docker compose -f deploy/compose.yml run --rm backup list
docker compose -f deploy/compose.yml exec postgres dropdb -U opentask --force opentask
docker compose -f deploy/compose.yml exec postgres createdb -U opentask opentask
docker compose -f deploy/compose.yml run --rm backup restore <ID>
docker compose -f deploy/compose.yml up -d
```

Do not go on to `dropdb` unless the second line said "Backup made and checked".

**After any restore**, personal data that was erased since that backup is back. Do those
erasures again (Settings > Data requests); note them before you go back, because the list
goes back too. Whole workspaces that were deleted since then come back as well, but the
app deletes them again by itself within minutes: `restore` takes that list from the newest
backup.

## 8. Receive real email (E11 S97)

This is for answers to notifications, and for email that is forwarded to make a task.
Also through Resend, with the same account; do part 6 first. Received emails count in
the same 100 a day: if much junk mail arrives, sign-in emails stop too until 00:00 UTC.
Resend keeps every received email in its own dashboard, in the United States; the
privacy notice (S135) must say so.

**Try it first, without DNS.** Your Resend account has a receiving address already:
Resend > Emails > Receiving > the three dots > Receiving address. It ends in
`<id>.resend.app`. Use that as the domain in step 4 and leave out steps 1 and 2. The app
must be on the server: Resend cannot reach your own computer.

1. Resend > Domains: add a part of your domain only for this, for example
   `in.example.com`, or turn on receiving for the domain of part 6. Do not use a domain
   that has mailboxes: their mail would stop arriving.
2. Add the DNS records it shows, with the MX record exactly as shown, and wait until
   they say "Verified".
3. Resend > API keys: make a second key, with **Full access**. The key of part 6 may only
   send. This one can read all your email at Resend, so keep it only in `deploy/.env` and
   your password manager. Then Resend > Webhooks > Add: address
   `https://<domain>/api/inbound/email`, event `email.received` only. Copy its signing
   secret. It is not the one of part 6.
4. On the server, `nano deploy/.env` and add these lines:

   ```bash
   INBOUND_PROVIDER=resend
   INBOUND_EMAIL_DOMAIN=in.example.com
   RESEND_INBOUND_API_KEY=re_...
   RESEND_INBOUND_WEBHOOK_SECRET=whsec_...
   ```

   Then `docker compose -f deploy/compose.yml up -d`, and copy the file into your
   password manager again.

The app reads an email only if the sender's domain has a DMARC record and the email
passes it, so that nobody can write in someone else's name. Gmail and Outlook have one.
A client's own domain may not: its emails are then listed as "Not verified". The client
can add the TXT record of part 6, step 3, to their domain.

If a mailbox such as Gmail asks you to confirm a forwarding address, its message is not
from an allowed sender. Read it in Resend > Emails > Receiving.

**Check it:**

1. In the app, Settings > Email capture: turn on an address, and allow your own email
   address as a sender. The address must end in your receiving domain.
2. Send an email with a small PDF to that address. Within a minute there is a new task
   with the text and the file.
3. Send one from an address that is not allowed. No task is made, and the list on the
   same page says "Sender not allowed".
4. Assign a task to yourself, and answer the notification with "Need 2 more days". The
   due date moves.

If an email is not there, look at Resend > Webhooks, which shows our answer to each call,
and at `docker compose -f deploy/compose.yml logs --since 1h app | grep inbound`:

| In the log or at Resend | What it means |
|---|---|
| 401 at Resend | The signing secret is missing or is the wrong one |
| `code=restricted_api_key` | The key may only send; make one with Full access |
| `code=no_api_key` | `RESEND_INBOUND_API_KEY` is missing |
| `code=no_address` | The email was for none of our forwarding or reply addresses |
| `code=too_large` | The text is over 1 MB |
| `code=host_...` | Resend keeps files at a new place; the app needs a change |

After a failure of ours, Resend tries again for about 28 hours, so a corrected setting is
often enough. After that, use "Replay" at Resend > Webhooks.

## 9. Send and receive real WhatsApp (E11 S98)

Straight through Meta, without a company in between. **This costs money**, unlike the
rest: Meta charges for each delivered message. In December 2026 its price list for India
said about Rs 0.115 for a "utility" message and Rs 0.86 for a "marketing" one; receiving
is free. Prices change, so look first:
<https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing>.
A new account may write to 250 different people in 24 hours, and to 2,000 after Meta has
verified the business.

You need a phone number that is **not used in WhatsApp**. If it is, delete that WhatsApp
account first; afterwards the number no longer works in the WhatsApp app.

1. At <https://developers.facebook.com/apps> make an app with the use case "Connect with
   customers through WhatsApp", and connect it to your business.
2. In WhatsApp Manager add your phone number and confirm it with the code you get. Add a
   payment method.
3. WhatsApp > API Setup shows the **Phone number ID** and the **WhatsApp Business Account
   ID**. Copy both. The first is not the phone number itself.
4. Business settings > System users: make one, give it your app and your WhatsApp account,
   and generate a token with `whatsapp_business_messaging` and
   `whatsapp_business_management`. If you choose a token that expires, put the date in
   your calendar: on that day WhatsApp stops.
5. App settings > Basic: copy the **App secret**.
6. Register the number, with a PIN of six digits that you choose and keep, and connect the
   app to the account:

   ```bash
   read -rs TOKEN   # paste the token, then Enter; it is not shown
   curl -X POST "https://graph.facebook.com/v27.0/<Phone number ID>/register" \
     -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"messaging_product":"whatsapp","pin":"<six digits>"}'
   curl -X POST "https://graph.facebook.com/v27.0/<Business Account ID>/subscribed_apps" \
     -H "Authorization: Bearer $TOKEN"
   ```

   Both answer `"success":true`.
7. WhatsApp Manager > Message templates: make the nine templates of
   `src/server/whatsapp/templates.ts`. The name, language (English), category (Utility)
   and text must be exactly the same; the samples are there too. Meta decides within 24
   hours. If it changes one to "Marketing", that message costs more; you can ask for a
   review.
8. On the server, make a verify token with `openssl rand -hex 32`. Then
   `nano deploy/.env` and add:

   ```bash
   WHATSAPP_PROVIDER=meta
   WHATSAPP_ACCESS_TOKEN=...
   WHATSAPP_PHONE_NUMBER_ID=...
   WHATSAPP_APP_SECRET=...
   WHATSAPP_VERIFY_TOKEN=...
   ```

   Then `docker compose -f deploy/compose.yml up -d`, and copy the file into your password
   manager again.
9. In the app at Meta, WhatsApp > Configuration: callback URL
   `https://<domain>/api/inbound/whatsapp` and the verify token of step 8. Press "Verify
   and save", then subscribe to the field `messages`. Set the app to **Live**.

**Check it:**

1. In My profile add your own number, turn WhatsApp on, and tick WhatsApp for "Assigned to
   me" and "Due-date reminders". Let a colleague assign you a task: the message arrives.
2. Send `T-<number> Done` from your phone, with the ID of that task. The task then says
   that it is reported done.
3. When a due-date reminder comes, use WhatsApp's **Reply** on it and write only `Done`.
   Then reply to another one with a photo. If the app asks for the task ID instead, tell
   the developer: Meta does not promise this part in its documentation.
4. This shows `SENT` for each message, or `FAILED` with the reason:

   ```bash
   docker compose -f deploy/compose.yml exec postgres psql -U opentask -d opentask -c \
     "SELECT created_at, template, status, attempts, last_error FROM outbound_whatsapp ORDER BY created_at DESC LIMIT 5"
   ```

`SENDING` for more than a few minutes means that Meta did not answer. The app does not
send that message again, because the person could get it twice. The log has
`event=whatsapp-not-sent` (with Meta's code: `meta_190` is an expired token,
`meta_132001` a template that is missing) or `event=whatsapp-not-delivered`.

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
- **A new major version of PostgreSQL** needs the same number in `deploy/compose.yml` and
  `deploy/backup.Dockerfile`, and a move of the data. It never happens by itself.
- **An idle free server can be taken away.** Oracle may reclaim a free server whose
  processor, memory and network were all hardly used (under 20%) for 7 days, and a
  small team may well stay under that. It warns by email first. Changing the account
  to Pay As You Go is what its warning suggests; I found no promise from Oracle that
  it is enough. People report a card charge of about 93 euros when changing, and
  anything above the free limits is then paid for, so set a budget alert. This is the
  main reason to have the backups of part 7, kept outside the server.
