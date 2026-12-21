// E10 S81: the HTTP contract of POST /api/inbound/email (no UI): 401 without the
// secret, 200 with an empty body for any valid-shaped request whatever happens
// to it, 400 for a bad shape. The result is read back from the database.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { query } from "./auth-db";
import { E2E_INBOUND_SECRET, postInbound } from "./helpers/inbound";
import { newAdmin } from "./client-work-db";

const hex = () => randomBytes(8).toString("hex");
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const token = () =>
  Array.from(randomBytes(26), (b) => ALPHABET[b % 32]).join("");

async function address(workspaceId: string) {
  const t = token();
  await query(
    "INSERT INTO capture_addresses (id, workspace_id, token, active) VALUES ($1, $2, $3, true)",
    [randomUUID(), workspaceId, t],
  );
  return `capture+${t}@in.e2e.example`;
}

const rows = (workspaceId: string) =>
  query<{ outcome: string; reason: string; subject: string | null; body: string | null }>(
    "SELECT outcome, reason, subject, body FROM inbound_messages WHERE workspace_id = $1",
    [workspaceId],
  );

test("401 without the secret or with a wrong one, and nothing is stored", async ({ request }) => {
  const admin = await newAdmin();
  const to = await address(admin.workspaceId);
  const mail = { to, from: `a${hex()}@client.example`, subject: "Hi" };
  expect((await postInbound(request, mail, null)).status()).toBe(401);
  expect((await postInbound(request, mail, "wrong-secret")).status()).toBe(401);
  expect(await rows(admin.workspaceId)).toHaveLength(0);
});

test("200 with an empty body for a sender that is not allowed; only metadata is kept", async ({ request }) => {
  const admin = await newAdmin();
  const to = await address(admin.workspaceId);
  const response = await postInbound(request, {
    to,
    from: `a${hex()}@client.example`,
    subject: `Subject ${hex()}`,
    text: `Body ${hex()}`,
    messageId: hex(),
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe("");
  expect(await rows(admin.workspaceId)).toEqual([
    { outcome: "REJECTED_SENDER", reason: "not_allowed", subject: null, body: null },
  ]);
});

test("200 for an unknown address and the same answer, with nothing stored; a repeat is processed once", async ({ request }) => {
  const admin = await newAdmin();
  const to = await address(admin.workspaceId);
  const unknown = await postInbound(request, {
    to: `capture+${token()}@in.e2e.example`,
    from: `a${hex()}@client.example`,
  });
  expect(unknown.status()).toBe(200);
  expect(await unknown.text()).toBe("");
  const mail = { to, from: `a${hex()}@client.example`, subject: "Hi", messageId: hex() };
  expect((await postInbound(request, mail)).status()).toBe(200);
  expect((await postInbound(request, mail)).status()).toBe(200);
  expect(await rows(admin.workspaceId)).toHaveLength(1);
});

test("400 for a bad shape or a body that is too large", async ({ request }) => {
  expect((await postInbound(request, { from: "a@b.example" })).status()).toBe(400);
  expect((await postInbound(request, { to: "x", from: "nonsense" })).status()).toBe(400);
  const notJson = await request.post("/api/inbound/email", {
    data: "not json",
    headers: { Authorization: `Bearer ${E2E_INBOUND_SECRET}`, "Content-Type": "text/plain" },
  });
  expect(notJson.status()).toBe(400);
  const huge = await postInbound(request, {
    to: "x@y.example",
    from: "a@b.example",
    text: "a".repeat(1024 * 1024 + 10),
  });
  expect(huge.status()).toBe(400);
});
