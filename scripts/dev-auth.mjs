// Local development only: no email is really sent.
//   npm run dev:user -- you@example.test "Your Name"   make a user who can sign in
//   npm run dev:link -- you@example.test               print their latest sign-in,
//                                                      sign-up or invitation link
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { PRIVACY_NOTICE_VERSION } from "../src/lib/privacy-notice.ts";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [command, address, name] = process.argv.slice(2);
const email = address?.normalize("NFKC").trim().toLowerCase();
if (!["user", "link"].includes(command) || !email?.includes("@")) {
  console.error("Usage: node scripts/dev-auth.mjs <user|link> <email> [name]");
  process.exit(1);
}

const url = process.env.DATABASE_URL;
const host = url ? new URL(url).hostname : "";
if (
  process.env.NODE_ENV === "production" ||
  !["127.0.0.1", "localhost"].includes(host)
) {
  console.error("Refusing: this script only works on a local database.");
  process.exit(1);
}

const db = new pg.Client({ connectionString: url });
await db.connect();
try {
  if (command === "user") await createUser();
  else await printLink();
} finally {
  await db.end();
}

async function createUser() {
  const existing = await db.query("SELECT id FROM users WHERE email = $1", [
    email,
  ]);
  if (existing.rowCount) {
    console.log(`${email} already exists; nothing changed.`);
    return;
  }
  const workspaceId = randomUUID();
  const userId = randomUUID();
  await db.query("BEGIN");
  await db.query(
    "INSERT INTO workspaces (id, name, updated_at) VALUES ($1, $2, now())",
    [workspaceId, "Local workspace"],
  );
  await db.query(
    "INSERT INTO users (id, email, name, updated_at) VALUES ($1, $2, $3, now())",
    [userId, email, name ?? null],
  );
  await db.query(
    `INSERT INTO memberships (id, workspace_id, user_id, role, updated_at)
     VALUES ($1, $2, $3, 'ADMIN', now())`,
    [randomUUID(), workspaceId, userId],
  );
  // Accepted already, so that signing in lands on the app and not on the privacy
  // notice (E11 S92). To see the notice, use a user made through sign-up.
  await db.query(
    `INSERT INTO consent_records (id, user_id, kind, action, version)
     VALUES ($1, $2, 'PRIVACY_NOTICE', 'ACCEPTED', $3)`,
    [randomUUID(), userId, PRIVACY_NOTICE_VERSION],
  );
  await db.query("COMMIT");
  console.log(`Created ${email} as Admin of "Local workspace".`);
}

async function printLink() {
  const { rows } = await db.query(
    `SELECT body FROM outbound_emails
     WHERE "to" = $1
       AND (body LIKE '%/sign-in/confirm?token=%'
         OR body LIKE '%/sign-up/confirm?token=%'
         OR body LIKE '%/confirm-email?token=%'
         OR body LIKE '%/invite?token=%')
     ORDER BY created_at DESC LIMIT 1`,
    [email],
  );
  // Not simply the first address: an invitation also quotes typed names.
  const link = rows[0]?.body.match(
    /^https?:\/\/\S+\/(?:sign-(?:in|up)\/confirm|confirm-email|invite)\?token=[0-9a-f]+$/m,
  )?.[0];
  if (!link) {
    console.error(
      `No link for ${email}. Request one on /sign-in or /sign-up, or invite them on /people.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(link);
}
