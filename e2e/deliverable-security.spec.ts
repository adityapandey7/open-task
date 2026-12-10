// S21 and S22 over raw HTTP: what the two file routes refuse.
import { expect, test } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { createSession, query, type TestUser } from "./auth-db";
import { addMember, addTasks, studio } from "./client-work-db";

type Person = TestUser & { membershipId: string };

const PDF = Buffer.from(
  `%PDF-1.7\n<script>alert(1)</script>\n${"x".repeat(64)}`,
);

async function seeded() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  await addTasks(admin, [
    { title: "One", owner: neha, clientId: greenleaf },
    { title: "Two", owner: neha, clientId: greenleaf },
  ]);
  return { ...all, neha, dev };
}

const cookieOf = async (user: Person, baseURL: string) => {
  const { name, value } = await createSession(user.userId, baseURL);
  return `${name}=${value}`;
};

/** One request exactly as written. `chunks` without a length are sent chunked. */
function raw(
  url: string,
  method: string,
  headers: Record<string, string>,
  chunks: Buffer[] = [],
) {
  return new Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: Buffer;
  }>((done, fail) => {
    const sending = httpRequest(url, { method, headers }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part) => parts.push(part));
      response.on("end", () =>
        done({
          status: response.statusCode!,
          headers: response.headers,
          body: Buffer.concat(parts),
        }),
      );
    });
    sending.on("error", fail);
    for (const chunk of chunks) sending.write(chunk);
    sending.end();
  });
}

const uploadHeaders = async (user: Person, baseURL: string) => ({
  cookie: await cookieOf(user, baseURL),
  origin: baseURL,
  "x-screen": user.membershipId,
  "x-file-name": "a.pdf",
  "x-replaces": "",
  "content-type": "application/octet-stream",
});

const sized = (headers: Record<string, string>, body: Buffer) => ({
  ...headers,
  "content-length": String(body.length),
});

const rows = (workspaceId: string) =>
  query<{ id: string; file_name: string; storage_key: string }>(
    "SELECT id, file_name, storage_key FROM deliverables WHERE workspace_id = $1",
    [workspaceId],
  );

const directory = () => process.env.E2E_FILE_STORAGE_DIR!;
const files = async () =>
  new Set(await readdir(directory()).catch(() => [] as string[]));

test("the upload address refuses forged, malformed and chunked requests", async ({
  baseURL,
}) => {
  const { admin, neha } = await seeded();
  const url = `${baseURL}/api/tasks/T-1/deliverable`;
  const good = await uploadHeaders(neha, baseURL!);
  const send = (headers: Record<string, string>, address = url, body = PDF) =>
    raw(address, "POST", sized(headers, body), [body]);

  const withoutOrigin: Record<string, string> = { ...good };
  delete withoutOrigin.origin;
  expect((await send(withoutOrigin)).status).toBe(403);
  for (const origin of [
    "null",
    `${baseURL}.evil.example`,
    `${baseURL}/`,
    baseURL!.replace("127.0.0.1", "localhost"),
    baseURL!.replace("http:", "https:"),
  ]) {
    expect((await send({ ...good, origin })).status, origin).toBe(403);
  }
  expect((await send({ ...good, "x-screen": "" })).status).toBe(409);
  expect((await send({ ...good, "x-file-name": "%E0%A4%A" })).status).toBe(400);
  expect((await send({ ...good, "x-replaces": "guess" })).status).toBe(409);
  for (const key of ["T-0", "t-1", "1", "T-999", "..%2F..", "T-1%00"]) {
    const answer = await send(good, `${baseURL}/api/tasks/${key}/deliverable`);
    expect(answer.status, key).toBe(403);
  }

  // No announced length: refused whatever is sent.
  const chunked = await raw(url, "POST", good, [PDF, PDF]);
  expect(chunked.status).toBe(400);

  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
    expect((await raw(url, method, good)).status, method).toBe(405);
  }
  const preflight = await raw(url, "OPTIONS", {
    origin: "https://evil.example",
    "access-control-request-method": "POST",
  });
  expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();
  expect(await rows(admin.workspaceId)).toEqual([]);
});

test("a download address serves only that task's current file, to people with access now", async ({
  baseURL,
}) => {
  const { admin, neha, dev } = await seeded();
  const upload = async (user: Person, task: string, name: string) => {
    const headers = await uploadHeaders(user, baseURL!);
    return raw(
      `${baseURL}/api/tasks/${task}/deliverable`,
      "POST",
      sized({ ...headers, "x-file-name": encodeURIComponent(name) }, PDF),
      [PDF],
    );
  };
  // A path-like name with control and direction characters.
  const before = await files();
  const hostile = '..\\..//etc/\r\nSet-Cookie: x="1"\u0000‮;%2e.pdf';
  expect((await upload(neha, "T-1", hostile)).status).toBe(200);
  const [first] = await rows(admin.workspaceId);
  expect(first.file_name).toBe('Set-Cookie: x="1";%2e.pdf');
  expect(first.storage_key).toMatch(/^[a-f0-9]{32}$/);
  expect(before.has(first.storage_key)).toBe(false);
  expect((await files()).has(first.storage_key)).toBe(true);

  const href = `${baseURL}/api/tasks/T-1/files/${first.id}`;
  const as = async (user: Person, address = href, method = "GET") =>
    raw(address, method, { cookie: await cookieOf(user, baseURL!) });

  const mine = await as(neha);
  expect(mine.status).toBe(200);
  expect(mine.body.equals(PDF)).toBe(true);
  expect(mine.headers).toMatchObject({
    "content-type": "application/pdf",
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  expect(mine.headers["content-disposition"]).toMatch(
    /^attachment; filename="Set-Cookie: x=_1_;_2e\.pdf"; filename\*=UTF-8''/,
  );
  expect(mine.headers["set-cookie"]).toBeUndefined();

  // The same id under another task, a guessed id, and the storage key.
  for (const address of [
    `${baseURL}/api/tasks/T-2/files/${first.id}`,
    `${baseURL}/api/tasks/T-1/files/${first.storage_key}`,
    `${baseURL}/api/tasks/T-1/files/..%2F..%2F.env`,
    `${baseURL}/api/tasks/T-999/files/${first.id}`,
  ]) {
    expect((await as(admin, address)).status, address).toBe(404);
  }
  // Another workspace's own T-1 with this file's id.
  const other = await seeded();
  expect((await upload(other.neha, "T-1", "theirs.pdf")).status).toBe(200);
  expect((await as(other.admin)).status).toBe(404);

  for (const method of ["HEAD", "POST", "PUT", "DELETE"]) {
    expect((await as(neha, href, method)).status, method).toBe(405);
  }

  // A watcher, only while watching.
  expect((await as(dev)).status).toBe(404);
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     SELECT gen_random_uuid()::text, workspace_id, id, $2 FROM tasks
     WHERE workspace_id = $1 AND number = 1`,
    [admin.workspaceId, dev.membershipId],
  );
  expect((await as(dev)).status).toBe(200);
  expect((await upload(dev, "T-1", "w.pdf")).status).toBe(403);
  await query("DELETE FROM task_watchers WHERE membership_id = $1", [
    dev.membershipId,
  ]);
  expect((await as(dev)).status).toBe(404);

  // A deactivated person's live session, and no session at all.
  const cookie = await cookieOf(neha, baseURL!);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    neha.membershipId,
  ]);
  for (const headers of [
    { cookie },
    {},
    { cookie: "authjs.session-token=x" },
  ]) {
    const answer = await raw(href, "GET", headers as Record<string, string>);
    expect(answer.status).toBe(307);
    expect(answer.headers.location).toBe("/sign-in?notice=required");
    expect(answer.headers["content-disposition"]).toBeUndefined();
  }
  const refused = await raw(
    `${baseURL}/api/tasks/T-1/deliverable`,
    "POST",
    sized(
      {
        cookie,
        origin: baseURL!,
        "x-screen": neha.membershipId,
        "x-file-name": "a.pdf",
        "x-replaces": first.id,
      },
      PDF,
    ),
    [PDF],
  );
  expect(refused.status).toBe(401);
});

test("uploads sent at once leave one deliverable and one file", async ({
  baseURL,
}) => {
  const { admin, neha } = await seeded();
  const body = Buffer.from(`%PDF-1.7\nat once ${neha.membershipId}`);
  const headers = await uploadHeaders(neha, baseURL!);
  const answers = await Promise.all(
    Array.from({ length: 6 }, () =>
      raw(
        `${baseURL}/api/tasks/T-1/deliverable`,
        "POST",
        sized(headers, body),
        [body],
      ),
    ),
  );
  expect(answers.map((answer) => answer.status).sort()).toEqual([
    200, 409, 409, 409, 409, 409,
  ]);
  const [row, ...rest] = await rows(admin.workspaceId);
  expect(rest).toEqual([]);
  // Other tests share the directory, so look only for these requests' content.
  const kept: string[] = [];
  for (const file of await files()) {
    const content = await readFile(join(directory(), file)).catch(() => null);
    if (content?.equals(body)) kept.push(file);
  }
  expect(kept).toEqual([row.storage_key]);
});

test("early refusals of a large body are still answered, and a huge task number is not an error", async ({
  baseURL,
}) => {
  const { neha } = await seeded();
  const good = await uploadHeaders(neha, baseURL!);
  const url = `${baseURL}/api/tasks/T-1/deliverable`;
  const big = Buffer.alloc(12 * 1024 * 1024, "a");
  expect((await raw(url, "POST", good, [big])).status).toBe(400);
  expect(
    (await raw(url, "POST", sized({ ...good, cookie: "" }, big), [big])).status,
  ).toBe(401);
  const huge = `${baseURL}/api/tasks/T-9999999999`;
  expect(
    (await raw(`${huge}/deliverable`, "POST", sized(good, PDF), [PDF])).status,
  ).toBe(403);
  expect(
    (await raw(`${huge}/files/x`, "GET", { cookie: good.cookie })).status,
  ).toBe(404);
});
