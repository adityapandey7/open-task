// S18 to S20 under attack: payloads, forged calls, revoked access, odd text.
import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addTasks,
  newAdmin,
  openAs,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import { button, captureCall, heading } from "./helpers";

// Everything that must never reach someone who may not read it.
const SECRETS = [
  "SECRET-internal-body",
  "SECRET-old-description",
  "SECRET-new-description",
  "Zubin Mistry",
];

async function seeded() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  const mira = await addMember(admin, "Mira Das", "MEMBER");
  const zubin = await addMember(admin, "Zubin Mistry", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const asha = await addMember(admin, "Asha Rao", "CLIENT");
  await addTasks(admin, [
    { title: "Hamper banner set", owner: neha, clientId: greenleaf },
  ]);
  const [{ id: taskId }] = await query<{ id: string }>(
    "SELECT id FROM tasks WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  await query("UPDATE tasks SET visibility = 'SHARED' WHERE id = $1", [taskId]);
  return { ...all, neha, dev, mira, zubin, farah, asha, taskId };
}
type Seed = Awaited<ReturnType<typeof seeded>>;

const watch = (seed: Seed, who: Member) =>
  query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), seed.admin.workspaceId, seed.taskId, who.membershipId],
  );

const unwatch = (who: Member) =>
  query("DELETE FROM task_watchers WHERE membership_id = $1", [
    who.membershipId,
  ]);

async function comment(
  seed: Seed,
  body: string,
  visibility: "INTERNAL" | "SHARED",
  mentions: Member[] = [],
) {
  const id = randomUUID();
  await query(
    `INSERT INTO comments (id, workspace_id, task_id, author_id, body, visibility)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      seed.admin.workspaceId,
      seed.taskId,
      seed.neha.membershipId,
      body,
      visibility,
    ],
  );
  for (const person of mentions) {
    await query(
      `INSERT INTO comment_mentions (id, workspace_id, comment_id, membership_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), seed.admin.workspaceId, id, person.membershipId],
    );
  }
  return id;
}

/** More than one page of Shared comments, after an Internal one with secrets. */
async function history(seed: Seed) {
  await comment(seed, "SECRET-internal-body @Zubin Mistry", "INTERNAL", [
    seed.zubin,
  ]);
  for (let n = 1; n <= 51; n += 1) await comment(seed, `Shared ${n}`, "SHARED");
  await query(
    `INSERT INTO activity_entries (id, workspace_id, entity_type, entity_id,
       actor_id, field, old_value, new_value, source)
     VALUES ($1, $2, 'task', $3, $4, 'description',
       'SECRET-old-description', 'SECRET-new-description', 'APP')`,
    [randomUUID(), seed.admin.workspaceId, seed.taskId, seed.neha.membershipId],
  );
}

const cookieOf = async (page: Page) =>
  (await page.context().cookies())
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");

async function cookieFor(page: Page, user: Member) {
  await signIn(page, user);
  return cookieOf(page);
}

const stored = async (workspaceId: string) =>
  JSON.stringify(
    await query(
      `SELECT 'w' AS kind, membership_id AS v FROM task_watchers WHERE workspace_id = $1
       UNION ALL SELECT 'g', tag_id FROM task_tags WHERE workspace_id = $1
       UNION ALL SELECT 'c', id FROM comments WHERE workspace_id = $1
       UNION ALL SELECT 'a', id FROM activity_entries WHERE workspace_id = $1
       ORDER BY 1, 2`,
      [workspaceId],
    ),
  );

test("pages, RSC and action answers carry nothing the reader may not see", async ({
  page,
  request,
}) => {
  const seed = await seeded();
  const { admin, farah, mira, asha, taskId } = seed;
  await watch(seed, farah);
  await history(seed);

  const documents = async (cookie: string) => {
    const bodies: string[] = [];
    for (const path of [
      "/tasks/T-1",
      "/tasks/T-1?tab=history",
      "/tasks/T-1/edit",
      "/tasks",
      "/home",
    ]) {
      for (const headers of [{ cookie }, { cookie, rsc: "1" }]) {
        const response = await request.get(path, {
          headers: headers as Record<string, string>,
        });
        bodies.push(await response.text());
      }
    }
    return bodies.join("\n");
  };

  // The Admin gets them, so their absence below means something.
  const full = await documents(await cookieFor(page, admin));
  expect(full).toContain("Shared 51");
  expect(full).toContain("Zubin Mistry");

  const guest = await documents(await cookieFor(page, farah));
  expect(guest).toContain("Shared 51");
  for (const secret of SECRETS) expect(guest).not.toContain(secret);

  for (const who of [mira, asha]) {
    const outsider = await documents(await cookieFor(page, who));
    for (const secret of [...SECRETS, "Shared 51", "Hamper banner set"]) {
      expect(outsider).not.toContain(secret);
    }
  }

  // The Guest's own "earlier comments" call, then the same call with the
  // Internal comment as the cursor.
  await openAs(page, farah, "/tasks/T-1");
  const earlier = await captureCall(
    page,
    page.getByRole("button", { name: "Show 1 earlier comment" }),
  );
  const cookie = await cookieOf(page);
  const [{ first }] = await query<{ first: string }>(
    "SELECT id AS first FROM comments WHERE task_id = $1 ORDER BY sequence LIMIT 1 OFFSET 1",
    [taskId],
  );
  const answer = await (
    await earlier(request, [farah.membershipId, "T-1", first], { cookie })
  ).text();
  expect(answer).toContain('"ok"');
  for (const secret of SECRETS) expect(answer).not.toContain(secret);
  const [{ internal }] = await query<{ internal: string }>(
    "SELECT id AS internal FROM comments WHERE task_id = $1 AND visibility = 'INTERNAL'",
    [taskId],
  );
  const probed = await (
    await earlier(request, [farah.membershipId, "T-1", internal], { cookie })
  ).text();
  expect(probed).toContain("denied");
  for (const secret of SECRETS) expect(probed).not.toContain(secret);
});

/** Each of the seven task panel calls, as an Admin's page would make it. */
async function capture(page: Page, seed: Seed) {
  await watch(seed, seed.dev);
  await history(seed);
  const [{ id: tagId }] = await query<{ id: string }>(
    "INSERT INTO tags (id, workspace_id, name) VALUES ($1, $2, 'Festive') RETURNING id",
    [randomUUID(), seed.admin.workspaceId],
  );
  await query(
    "INSERT INTO task_tags (id, workspace_id, task_id, tag_id) VALUES ($1, $2, $3, $4)",
    [randomUUID(), seed.admin.workspaceId, seed.taskId, tagId],
  );
  await openAs(page, seed.admin, "/tasks/T-1");
  const removeWatcher = await captureCall(page, "Remove Dev Patel");
  await page.reload();
  await page.waitForLoadState("networkidle");
  const removeTag = await captureCall(page, "Remove Festive");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Add a watcher").selectOption({ label: "Mira Das" });
  const addWatcher = await captureCall(
    page,
    page
      .locator('main section[aria-label="Watchers"]')
      .getByRole("button", { name: "Add" }),
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Add a tag").fill("Forged");
  const addTag = await captureCall(
    page,
    page
      .locator('main section[aria-label="Tags"]')
      .getByRole("button", { name: "Add" }),
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Add a comment").fill("Forged comment");
  const postComment = await captureCall(page, "Post comment");
  await page.reload();
  await page.waitForLoadState("networkidle");
  const loadComments = await captureCall(
    page,
    page.getByRole("button", { name: /earlier comment/ }),
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  const loadHistory = await captureCall(
    page,
    page.getByRole("tab", { name: "History" }),
  );
  return {
    tagId,
    addWatcher,
    removeWatcher,
    addTag,
    removeTag,
    postComment,
    loadComments,
    loadHistory,
  };
}

test("forged calls across roles and workspaces change and reveal nothing", async ({
  page,
  request,
}) => {
  const seed = await seeded();
  const { admin, dev, mira, zubin, farah, asha, arjun, rahul, taskId } = seed;
  await watch(seed, farah);
  const calls = await capture(page, seed);
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    rahul.membershipId,
  ]);

  const outsider = await newAdmin();
  await addTasks(outsider, [{ title: "Their own task", owner: outsider }]);

  const send = async (
    call: (typeof calls)["addTag"],
    as: Member,
    args: unknown[],
    ctx: APIRequestContext = request,
  ) => {
    const cookie = await cookieFor(page, as);
    const response = await call(ctx, [as.membershipId, "T-1", ...args], {
      cookie,
    });
    return response.text();
  };
  const hello = { body: "Forged comment", visibility: "SHARED", mentions: [] };
  const leaks = (text: string) => {
    for (const secret of SECRETS) expect(text).not.toContain(secret);
  };
  const edits = (): [(typeof calls)["addTag"], unknown[]][] => [
    [calls.addWatcher, [mira.membershipId]],
    [calls.removeWatcher, [dev.membershipId]],
    [calls.addTag, ["Forged"]],
    [calls.removeTag, [calls.tagId]],
  ];
  const before = await stored(admin.workspaceId);

  // Watchers read, never change watchers or tags.
  for (const who of [dev, farah, mira, asha, rahul, seed.neha]) {
    for (const [call, args] of edits()) {
      expect(await send(call, who, args)).toContain("denied");
    }
  }
  // Who may not post.
  expect(await send(calls.postComment, farah, [hello])).toContain(
    "not-allowed",
  );
  for (const who of [mira, asha, rahul]) {
    for (const call of [calls.loadComments, calls.loadHistory]) {
      const answer = await send(call, who, []);
      expect(answer).toContain("denied");
      leaks(answer);
    }
    expect(await send(calls.postComment, who, [hello])).toContain("denied");
  }
  // Another workspace: its own T-1 answers, and ours stays untouched.
  for (const call of [calls.loadComments, calls.loadHistory]) {
    leaks(await send(call, outsider, []));
  }
  await send(calls.removeWatcher, outsider, [dev.membershipId]);
  await send(calls.removeTag, outsider, [calls.tagId]);
  expect(await send(calls.addWatcher, outsider, [mira.membershipId])).toContain(
    "cannot-watch",
  );
  expect(
    await send(calls.postComment, outsider, [
      { ...hello, visibility: "INTERNAL", mentions: [dev.membershipId] },
    ]),
  ).toContain("mention");
  // Someone else's screen id.
  const cookie = await cookieFor(page, mira);
  const stale = await calls.loadComments(request, [admin.membershipId, "T-1"], {
    cookie,
  });
  expect(await stale.text()).toContain("stale");

  // Mentions of people who cannot see the comment, by someone who may post.
  for (const [mention, visibility] of [
    [farah, "INTERNAL"],
    [asha, "SHARED"],
    [mira, "SHARED"],
    [rahul, "INTERNAL"],
    [outsider, "SHARED"],
    [dev, "SHARED"], // oneself
  ] as const) {
    const answer = await send(calls.postComment, dev, [
      { body: "hi", visibility, mentions: [mention.membershipId] },
    ]);
    expect(answer, `${mention.name} ${visibility}`).toContain("mention");
  }
  expect(await stored(admin.workspaceId)).toBe(before);

  // The same calls work for those who may: the above was not vacuous.
  expect(await send(calls.addTag, arjun, ["Forged"])).toContain('"ok"');

  // A watcher removed since: every call that was theirs is refused.
  const [{ second }] = await query<{ second: string }>(
    "SELECT id AS second FROM comments WHERE task_id = $1 ORDER BY sequence LIMIT 1 OFFSET 1",
    [taskId],
  );
  expect(await send(calls.loadComments, dev, [second])).toContain(
    "SECRET-internal-body",
  );
  await unwatch(dev);
  await unwatch(farah);
  const after = await stored(admin.workspaceId);
  for (const who of [dev, farah]) {
    for (const call of [calls.loadComments, calls.loadHistory]) {
      const answer = await send(call, who, []);
      expect(answer).toContain("denied");
      leaks(answer);
    }
    expect(await send(calls.postComment, who, [hello])).toContain("denied");
    for (const path of ["/tasks/T-1", "/tasks/T-1?tab=history", "/tasks"]) {
      const response = await request.get(path, {
        headers: { cookie: await cookieFor(page, who) },
      });
      const html = await response.text();
      expect(html).not.toContain("Hamper banner set");
      leaks(html);
    }
  }
  expect(await stored(admin.workspaceId)).toBe(after);
  // Zubin was only ever mentioned: that grants nothing.
  expect(await send(calls.loadComments, zubin, [])).toContain("denied");
  expect(
    await query(
      "SELECT 1 FROM comments WHERE task_id <> $1 AND workspace_id = $2",
      [taskId, admin.workspaceId],
    ),
  ).toHaveLength(0);
});

test("a removed watcher's open page gives up nothing more", async ({
  page,
}) => {
  const seed = await seeded();
  const { dev, farah } = seed;
  await watch(seed, dev);
  await watch(seed, farah);
  await history(seed);

  await openAs(page, dev, "/tasks/T-1");
  await unwatch(dev);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("SECRET");

  await openAs(page, farah, "/tasks/T-1");
  await unwatch(farah);
  await page.getByRole("button", { name: "Show 1 earlier comment" }).click();
  await expect(heading(page, "Page not found")).toBeVisible();
});

test("a person deactivated with the page open gets no history", async ({
  page,
}) => {
  const seed = await seeded();
  await watch(seed, seed.dev);
  await history(seed);
  await openAs(page, seed.dev, "/tasks/T-1");
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    seed.dev.membershipId,
  ]);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.locator("body")).not.toContainText("SECRET");
});

test("markup and odd text are shown as typed, in every place", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (open) => {
    errors.push(open.message());
    void open.dismiss();
  });
  const seed = await seeded();
  const name = '<img src=x onerror=alert(1)> (.*) $& "Q"';
  const odd = await addMember(seed.admin, name, "MEMBER");
  await openAs(page, seed.admin, "/tasks/T-1");

  await page.getByLabel("Add a watcher").selectOption({ label: name });
  await page
    .locator('main section[aria-label="Watchers"]')
    .getByRole("button", { name: "Add" })
    .click();
  const chips = page.locator("main .chip > span");
  await expect(chips).toHaveText([name]);

  const tag = "<script>alert(1)</script>";
  await page.getByLabel("Add a tag").fill(tag);
  await page.getByLabel("Add a tag").press("Enter");
  await expect(chips).toHaveText([name, tag]);

  const box = page.getByLabel("Add a comment");
  await box.pressSequentially("@<img");
  // As on a slow computer: nothing may move the caret once typing goes on.
  await page.evaluate(() => {
    window.requestAnimationFrame = (callback) =>
      window.setTimeout(() => callback(performance.now()), 150);
  });
  await page.getByRole("option", { name: name }).click();
  await expect(box).toHaveValue(`@${name} `);
  await box.pressSequentially("</p><b>bold</b> {{7*7}} 😀", { delay: 20 });
  await button(page, "Post comment").click();
  const posted = page.locator("main li.comment p");
  await expect(posted).toHaveText(`@${name} </p><b>bold</b> {{7*7}} 😀`);
  await expect(posted.locator(".mention")).toHaveText(`@${name}`);
  expect(
    await query("SELECT 1 FROM comment_mentions WHERE membership_id = $1", [
      odd.membershipId,
    ]),
  ).toHaveLength(1);

  await page.reload();
  await expect(posted.locator(".mention")).toHaveText(`@${name}`);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator("main ol.history .what")).toContainText([
    "added an Internal comment",
    `added tag ${tag}`,
    `added watcher ${name}`,
  ]);
  await expect(page.locator("main img, main b, main script")).toHaveCount(0);
  expect(errors).toEqual([]);
});
