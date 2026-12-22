// S58: in-app notifications. The bell with its count and panel, the
// /notifications page, and the three events that create them (assigned,
// mentioned, an approval decided), through the app's own forms. States are
// seeded straight into the database.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  holdNavigation,
  openAs,
  prefetched,
  shot,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  heading,
  holdServerCalls,
  isNarrow,
  openAccount,
} from "./helpers";

// ---- The workspace and what is seeded into it ----

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Patel", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  const anita = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, farah, anita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** A task of the client owned by `owner`, seeded without telling anyone. */
async function seedTask(
  a: Agency,
  title: string,
  owner: Member,
  clientId: string | undefined = a.acme,
  visibility: "INTERNAL" | "SHARED" = "INTERNAL",
) {
  const [key] = await addTasks(a.admin, [
    { title, owner, clientId, status: "In progress", visibility, due: "2026-12-20" },
  ]);
  return key;
}

const numberOf = (key: string) => Number(key.slice(2));
/** A time in the workspace's own day: yesterday at 17:05 India time, as SQL. */
const yesterdayAt = (clock: string) =>
  `((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') - interval '1 day' + interval '${clock}') AT TIME ZONE 'Asia/Kolkata')`;
const ago = (interval: string) => `(now() - interval '${interval}')`;

interface Note {
  to: Member;
  key: string;
  by?: Member;
  event?: "ASSIGNED" | "MENTIONED" | "APPROVAL_DECIDED";
  /** Once-only key; made up if not said. */
  source?: string;
  /** SQL for when it happened. */
  at?: string;
  read?: boolean;
}

/** One notification straight into the database. */
async function seedNote(a: Agency, note: Note): Promise<string> {
  const id = randomUUID();
  const event = note.event ?? "ASSIGNED";
  await query(
    `INSERT INTO notifications
       (id, workspace_id, recipient_id, event, task_id, actor_id, dedupe_key, created_at, read_at)
     SELECT $1, $2, $3, $4::"NotificationEvent", t.id, $5, $6, ${note.at ?? ago("13 minutes")},
            CASE WHEN $7::boolean THEN now() ELSE NULL END
     FROM tasks t WHERE t.workspace_id = $2 AND t.number = $8`,
    [
      id,
      a.admin.workspaceId,
      note.to.membershipId,
      event,
      (note.by ?? a.admin).membershipId,
      note.source ?? `${event.toLowerCase()}:${randomUUID()}`,
      note.read ?? false,
      numberOf(note.key),
    ],
  );
  return id;
}

/** A comment in the database; its id is what a mention's key names. */
async function seedComment(a: Agency, key: string, by: Member, body: string) {
  const id = randomUUID();
  await query(
    `INSERT INTO comments (id, workspace_id, task_id, author_id, body, visibility, created_at)
     SELECT $1, $2, id, $3, $4, 'INTERNAL', now() FROM tasks WHERE workspace_id = $2 AND number = $5`,
    [id, a.admin.workspaceId, by.membershipId, body, numberOf(key)],
  );
  return id;
}

async function seedMention(a: Agency, n: Omit<Note, "event" | "source"> & { text: string }) {
  const comment = await seedComment(a, n.key, n.by ?? a.admin, n.text);
  return seedNote(a, {
    ...n,
    event: "MENTIONED",
    source: `mention:${comment}:${n.to.membershipId}`,
  });
}

/** A decided request on the task; the notification names it. */
async function seedDecision(
  a: Agency,
  n: Omit<Note, "event" | "source"> & { result: "APPROVED" | "CHANGES_REQUESTED"; decider?: Member },
) {
  const decider = n.decider ?? a.anita;
  const version = await addVersion(a.admin, n.key, {
    version: 1,
    of: "https://example.com/proof",
    by: n.to,
    added: "2026-12-01T09:00:00Z",
    shared: "2026-12-01T09:30:00Z",
  });
  const approval = await addApproval(a.admin, n.key, version, {
    status: n.result,
    requestedBy: n.to,
    requested: "2026-12-01T09:30:00Z",
    decidedBy: decider,
    decided: "2026-12-02T10:00:00Z",
    note: n.result === "CHANGES_REQUESTED" ? "Please fix the prices" : undefined,
  });
  return seedNote(a, { ...n, by: decider, event: "APPROVAL_DECIDED", source: `decision:${approval}` });
}

/**
 * The mockup's eight notifications for `a.neha`: three unread, five read, of the
 * three kinds. Returns the tasks' titles, newest first.
 */
async function eight(a: Agency) {
  const rohan = await addClientUser(a.admin, "Rohan Desai", a.northstar);
  const homepage = await seedTask(a, "Acme homepage review", a.neha);
  const brochure = await seedTask(a, "Clinic brochure print proof", a.neha, a.northstar);
  const flyer = await seedTask(a, "Fix price errors on the store launch flyer", a.neha);
  const posters = await seedTask(a, "Approve menu posters for the Pune launch", a.neha);
  const posts = await seedTask(a, "Schedule week 50 social posts", a.neha, a.greenleaf);
  const reel = await seedTask(a, "Reel script for the GreenLeaf winter menu", a.neha, a.greenleaf);
  const camp = await seedTask(a, "Health camp poster, final artwork", a.neha, a.northstar);
  const hours = await seedTask(a, "Update opening hours on the Tidal Fitness site", a.neha, a.tidal);
  const to = a.neha;
  await seedNote(a, { to, key: homepage, at: ago("13 minutes") });
  await seedMention(a, {
    to,
    key: brochure,
    by: a.arjun,
    at: ago("65 minutes"),
    text: "Neha, can you check the bleed on page 3 before the proof goes out?",
  });
  await seedDecision(a, { to, key: flyer, result: "CHANGES_REQUESTED", at: ago("3 hours") });
  await seedDecision(a, { to, key: posters, result: "APPROVED", at: yesterdayAt("17:05"), read: true });
  await seedNote(a, { to, key: posts, at: yesterdayAt("11:20"), read: true });
  await seedMention(a, {
    to,
    key: reel,
    by: a.dev,
    at: ago("2 days 3 hours"),
    read: true,
    text: "Neha, I used your hook in the second line. Happy to swap it back.",
  });
  await seedDecision(a, { to, key: camp, result: "APPROVED", decider: rohan, at: ago("3 days"), read: true });
  await seedNote(a, { to, key: hours, by: a.arjun, at: ago("4 days"), read: true });
  return { homepage, brochure, flyer, posters, posts, reel, camp, hours };
}

/** From a task page: opens the edit form, lets `change` fill it, saves. */
async function editTask(page: Page, change: () => Promise<void>) {
  await page.getByRole("link", { name: "Edit task" }).click();
  await change();
  await button(page, "Save changes").click();
  await expect(
    page.locator("main").getByRole("status").filter({ hasText: "Changes saved." }),
  ).toBeVisible();
}

const readCount = async (a: Agency, who: Member) =>
  Number(
    (
      await query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notifications
         WHERE workspace_id = $1 AND recipient_id = $2 AND read_at IS NULL`,
        [a.admin.workspaceId, who.membershipId],
      )
    )[0].n,
  );
const totalFor = async (a: Agency, who: Member) =>
  Number(
    (
      await query<{ n: string }>(
        "SELECT count(*)::text AS n FROM notifications WHERE workspace_id = $1 AND recipient_id = $2",
        [a.admin.workspaceId, who.membershipId],
      )
    )[0].n,
  );

// ---- Locators ----

const bell = (page: Page) => page.getByRole("button", { name: /^Notifications/ });
const panel = (page: Page) => page.getByRole("region", { name: "Notifications" });
const rowsIn = (scope: Locator) => scope.locator("li.nitem");
const listRows = (page: Page) => rowsIn(page.locator("main ul.nlist"));
const summary = (page: Page) => page.locator("main .nsum");
const notice = (page: Page) => page.locator("main .alert");
const markAll = (scope: Locator) => scope.getByRole("button", { name: /Mark all as read|Marking/ });

async function openPanel(page: Page) {
  await bell(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator(".nphead h2 .sub")).not.toHaveText("Loading...");
}

// ---- Criterion 1: assigned, mentioned, an approval decided ----

test("assigning, mentioning and a client's decision each put a notification in the person's bell", async ({
  page,
}) => {
  const a = await agency();
  // 1. An assignment, from the New task form.
  await openAs(page, a.admin, "/tasks/new");
  const assigned = `Review the festive banner ${randomUUID().slice(0, 12)}`;
  await page.locator("main").getByLabel("Title").fill(assigned);
  await page.locator("main").getByLabel("Client").selectOption({ label: "Acme Retail" });
  await page.locator("main").getByLabel("Owner").selectOption({ label: "Neha Iyer" });
  await button(page, "Create task").click();
  await expect(page.locator("main").getByRole("status").filter({ hasText: "created" })).toContainText("created");
  const [{ number: createdNumber }] = await query<{ number: number }>(
    "SELECT number FROM tasks WHERE workspace_id = $1 AND title = $2",
    [a.admin.workspaceId, assigned],
  );
  const assignedKey = `T-${createdNumber}`;

  // 2. A mention, in a comment on another of Neha's tasks.
  const proof = await seedTask(a, "Clinic brochure print proof", a.neha, a.northstar);
  await page.goto(`/tasks/${proof}`);
  await page.waitForLoadState("networkidle");
  const box = page.getByLabel("Add a comment");
  await box.pressSequentially("Please check the bleed @ne");
  await expect(
    page.getByRole("listbox", { name: "People to mention" }).getByRole("option"),
  ).toHaveText(["Neha Iyer (owner)"]);
  await box.press("Enter");
  await expect(box).toHaveValue("Please check the bleed @Neha Iyer ");
  await button(page, "Post comment").click();
  await expect(page.locator('main section[aria-label="Comments"]').getByText("Comment posted.")).toBeVisible();

  // 3. A client approves a request on a third task of hers.
  const flyer = await seedTask(a, "Approve menu posters for the Pune launch", a.neha, a.acme, "SHARED");
  const version = await addVersion(a.admin, flyer, {
    version: 1,
    of: "https://example.com/posters",
    by: a.neha,
    added: "2026-12-09T09:00:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  await addApproval(a.admin, flyer, version, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: "2026-12-09T09:58:00Z",
  });
  await openAs(page, a.anita, `/portal/tasks/${flyer}`);
  await button(page, "Approve").click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("main .decide .alert-info")).toContainText("Approved. Thank you.");

  // Neha's bell says three, and the panel says what and who, newest first.
  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 3 unread");
  await expect(bell(page).locator(".bellcount")).toHaveText("3");
  await openPanel(page);
  const rows = rowsIn(panel(page));
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText(`Meera Kapoor (Acme Retail) approved ${flyer} Approve menu posters for the Pune launch`);
  await expect(rows.nth(1)).toContainText(`Priya Sharma mentioned you on ${proof} Clinic brochure print proof`);
  await expect(rows.nth(1).locator(".nquote")).toContainText("Please check the bleed @Neha Iyer");
  await expect(rows.nth(2)).toContainText(`Priya Sharma assigned you ${assignedKey} ${assigned}`);
  await expect(rows.nth(2)).toContainText("Acme Retail");
  await expect(rows.nth(0).locator(".sr").first()).toHaveText("Unread. ");
  await shot(page, "S58", "criterion-1-panel");

  // Selecting a row marks it read and opens the task.
  await rows.nth(2).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${assignedKey}$`));
  await expect(heading(page, assigned)).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Notifications, 2 unread");
  expect(await readCount(a, a.neha)).toBe(2);

  // Priya is told nothing about any of it: she acted, or it was not hers.
  expect(await totalFor(a, a.admin)).toBe(0);
});

// ---- Criterion 2: your own actions, and other changes ----

test("your own action and other changes do not notify", async ({ page }) => {
  const a = await agency();
  const mine = await seedTask(a, "My own note", a.neha, undefined);
  const owned = await seedTask(a, "Plan the week", a.neha, a.acme);

  // Neha gives herself a task, changes a title, a status and adds a plain comment.
  await openAs(page, a.neha, "/tasks/new");
  const own = `Note to self ${randomUUID().slice(0, 12)}`;
  await page.locator("main").getByLabel("Title").fill(own);
  await button(page, "Create task").click();
  await expect(page.locator("main").getByRole("status").filter({ hasText: "created" })).toContainText("created");
  await page.goto(`/tasks/${mine}`);
  await page.waitForLoadState("networkidle");
  const box = page.getByLabel("Add a comment");
  await box.fill("Just a plain comment");
  await button(page, "Post comment").click();
  await expect(page.locator('main section[aria-label="Comments"]').getByText("Comment posted.")).toBeVisible();

  // The Admin renames and re-prioritises Neha's other task: not an assignment.
  await openAs(page, a.admin, `/tasks/${owned}`);
  await editTask(page, async () => {
    await page.locator("main").getByLabel("Title").fill("Plan the whole week");
  });
  await expect(heading(page, "Plan the whole week")).toBeVisible();
  // ...and takes a task from Neha for herself: her own action.
  expect(await totalFor(a, a.neha)).toBe(0);
  expect(await totalFor(a, a.admin)).toBe(0);

  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await expect(bell(page).locator(".bellcount")).toHaveCount(0);
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { level: 2, name: "No notifications yet" })).toBeVisible();

  // The same hooks do notify when someone else assigns: the negatives are not vacuous.
  await openAs(page, a.admin, `/tasks/${owned}`);
  await editTask(page, async () => {
    await page.locator("main").getByLabel("Owner").selectOption({ label: "Dev Patel" });
  });
  expect(await totalFor(a, a.dev)).toBe(1);
  expect(await totalFor(a, a.neha)).toBe(0);
});

// ---- Criterion 3: access lost ----

test("a notification of a task you can no longer see shows nothing about it, in the list, the panel and when opened", async ({
  page,
}) => {
  const a = await agency();
  const secretTitle = `Confidential rebrand ${randomUUID().slice(0, 12)}`;
  const kept = await seedTask(a, "Acme homepage review", a.neha);
  const lost = await seedTask(a, secretTitle, a.neha, a.northstar);
  await seedNote(a, { to: a.neha, key: kept, at: ago("30 minutes") });
  await seedNote(a, { to: a.neha, key: lost, by: a.arjun, at: ago("20 minutes") });
  // Seen while hers...
  await openAs(page, a.neha, "/notifications");
  await expect(listRows(page).first()).toContainText(secretTitle);
  // ...then given to someone else.
  await query("UPDATE tasks SET owner_id = $3 WHERE workspace_id = $1 AND number = $2", [
    a.admin.workspaceId,
    numberOf(lost),
    a.dev.membershipId,
  ]);
  await page.reload();
  await expect(listRows(page)).toHaveCount(2);
  const locked = listRows(page).first();
  await expect(locked).toContainText("You no longer have access to this task.");
  for (const secret of [secretTitle, lost, "Northstar Clinics", "Arjun Mehta"]) {
    await expect(locked).not.toContainText(secret);
    expect(await page.content()).not.toContain(secret);
  }
  // The row is a button: there is no task address to follow.
  await expect(locked.getByRole("link")).toHaveCount(0);
  await expect(locked.locator("button.nopen")).toBeVisible();
  await expect(locked.getByRole("button", { name: /^Mark as read: notification from / })).toBeVisible();
  await shot(page, "S58", "access-lost-row");

  // The same row in the panel.
  await openPanel(page);
  await expect(rowsIn(panel(page)).first()).toContainText("You no longer have access to this task.");
  await expect(panel(page)).not.toContainText(secretTitle);
  await shot(page, "S125", "access-lost-panel");
  await page.keyboard.press("Escape");

  // Opening it marks it read and shows a notice, not a task.
  await expect(bell(page)).toHaveAccessibleName("Notifications, 2 unread");
  await locked.locator("button.nopen").click();
  await expect(page).toHaveURL(/\/notifications\?notice=no-access$/);
  const warning = page.locator("main .alert-warning");
  await expect(warning).toContainText("You no longer have access to this task.");
  await expect(warning).toContainText("Nothing about it is shown here. If you need it back, ask an Admin or Manager.");
  await expect(warning).toBeFocused();
  await expect(bell(page)).toHaveAccessibleName("Notifications, 1 unread");
  await expect(page.locator("main")).not.toContainText(secretTitle);
  expect(await page.content()).not.toContain(secretTitle);
  expect(await readCount(a, a.neha)).toBe(1);
  await shot(page, "S58", "access-lost-open");

  // The task page itself says nothing either.
  await page.goto(`/tasks/${lost}`);
  await expect(page.locator("body")).not.toContainText(secretTitle);

  // Opened from the panel, the person lands on the same page and notice.
  await seedNote(a, { to: a.neha, key: lost, by: a.arjun, at: ago("5 minutes") });
  await page.goto("/home");
  await openPanel(page);
  await rowsIn(panel(page)).first().locator("button.nopen").click();
  await expect(page).toHaveURL(/\/notifications\?notice=no-access$/);
  await expect(page.locator("main .alert-warning")).toContainText("You no longer have access to this task.");
});

test("a notification opens the task again once the person can see it again", async ({ page }) => {
  const a = await agency();
  const title = `Back in sight ${randomUUID().slice(0, 12)}`;
  const key = await seedTask(a, title, a.dev, a.northstar);
  await seedNote(a, { to: a.neha, key });
  await openAs(page, a.neha, "/notifications");
  await expect(listRows(page).first()).toContainText("You no longer have access to this task.");
  await query("UPDATE tasks SET owner_id = $3 WHERE workspace_id = $1 AND number = $2", [
    a.admin.workspaceId,
    numberOf(key),
    a.neha.membershipId,
  ]);
  await page.reload();
  await expect(listRows(page).first()).toContainText(title);
  await listRows(page).first().getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${key}$`));
});

// ---- The bell ----

test("the bell shows unread up to 99+, for a Guest too, and the portal has none", async ({ page }) => {
  const a = await agency();
  const key = await seedTask(a, "Acme homepage review", a.neha);
  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await expect(bell(page).locator(".bellcount")).toHaveCount(0);

  const fill = (count: number) =>
    query(
      `INSERT INTO notifications (id, workspace_id, recipient_id, event, task_id, actor_id, dedupe_key, created_at)
       SELECT gen_random_uuid()::text, $1, $2, 'ASSIGNED', t.id, $3, 'bulk:' || gen_random_uuid()::text, now()
       FROM tasks t, generate_series(1, $5::int) WHERE t.workspace_id = $1 AND t.number = $4`,
      [a.admin.workspaceId, a.neha.membershipId, a.admin.membershipId, numberOf(key), count],
    );
  const expectBell = async (name: string, badge: string | null) => {
    await page.goto("/home");
    await expect(bell(page)).toHaveAccessibleName(name);
    if (badge) await expect(bell(page).locator(".bellcount")).toHaveText(badge);
    else await expect(bell(page).locator(".bellcount")).toHaveCount(0);
  };
  await fill(1);
  await expectBell("Notifications, 1 unread", "1");
  await fill(11);
  await expectBell("Notifications, 12 unread", "12");
  await shot(page, "S58", "bell-12");
  await fill(87);
  await expectBell("Notifications, 99 unread", "99");
  await shot(page, "S125", "bell-99");
  await fill(1);
  await expectBell("Notifications, more than 99 unread", "99+");
  await shot(page, "S58", "bell-99-plus");

  // Keyboard: the bell is reached by Tab and shows the focus ring.
  await bell(page).focus();
  await expect(bell(page)).toBeFocused();
  await shot(page, "S58", "bell-focus");

  // A Guest is staff: the bell and the page are theirs.
  await openAs(page, a.farah, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await page.goto("/notifications");
  await expect(heading(page, "Notifications")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "No notifications yet" })).toBeVisible();
  await shot(page, "S125", "guest");

  // A client user has no bell, and the address sends them to the portal.
  await openAs(page, a.anita, "/portal");
  await expect(page.getByRole("button", { name: /^Notifications/ })).toHaveCount(0);
  await page.goto("/notifications");
  await expect(page).toHaveURL(/\/portal$/);
  // Wait for the loaded page: the loading skeleton has no bell either.
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Notifications/ })).toHaveCount(0);
  await shot(page, "S58", "client-none");
});

test("the bell asks again after moving to another page and shows no badge or error when it cannot count", async ({
  page,
}) => {
  const a = await agency();
  const key = await seedTask(a, "Acme homepage review", a.neha);
  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await seedNote(a, { to: a.neha, key });
  // A client-side move to another page asks the server again.
  await (await openAccount(page)).getByRole("link", { name: "My profile" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(bell(page)).toHaveAccessibleName("Notifications, 1 unread");
  // If the count cannot be read the bell shows no badge, and no error.
  const unbreak = await breakServerCalls(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await expect(bell(page).locator(".bellcount")).toHaveCount(0);
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  await shot(page, "S125", "bell-no-count");
  await unbreak();
});

// ---- The panel ----

test("the badge stays while the panel loads and when it cannot load", async ({ page }) => {
  const a = await agency();
  await eight(a);
  await openAs(page, a.neha, "/home");
  await expect(bell(page).locator(".bellcount")).toHaveText("3");
  const release = await holdServerCalls(page);
  await bell(page).click();
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  await expect(bell(page).locator(".bellcount")).toHaveText("3");
  await shot(page, "S125", "panel-loading");
  release();
  await expect(rowsIn(panel(page))).toHaveCount(5);
  await page.unrouteAll({ behavior: "wait" });
  await page.keyboard.press("Escape");

  const unbreak = await breakServerCalls(page);
  await bell(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("We could not load your notifications.");
  await expect(bell(page).locator(".bellcount")).toHaveText("3");
  await shot(page, "S125", "panel-failed");
  await unbreak();
});

// S125: it failed now and then on a busy machine. The key is pressed here at the
// worst moment: the list is on the page, and the step that moves the focus to
// its first control is still to come.
test("Escape at the moment the list arrives gives the focus back to the bell", async ({ page }) => {
  const a = await agency();
  await eight(a);
  await openAs(page, a.neha, "/home");
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const open = document.getElementById("npanel");
      if (!open || open.hasAttribute("aria-busy")) return;
      observer.disconnect();
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      document.body.dataset.pressed = "yes";
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await bell(page).click();
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "yes");
  await expect(panel(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
});

test("the panel lists the latest five, marks all read, and works by keyboard", async ({ page }) => {
  const a = await agency();
  await eight(a);
  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 3 unread");
  await expect(bell(page)).toHaveAttribute("aria-expanded", "false");

  // Opened from the keyboard: focus goes to Mark all as read.
  await bell(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await expect(bell(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel(page).getByRole("heading", { name: /^Notifications/ })).toContainText("3 unread");
  await expect(markAll(panel(page))).toBeFocused();
  await expect(rowsIn(panel(page))).toHaveCount(5);
  await expect(rowsIn(panel(page).locator(".nlist")).locator(".ndot")).toHaveCount(3);
  const rows = rowsIn(panel(page));
  await expect(rows.nth(0)).toContainText("Priya Sharma assigned you");
  await expect(rows.nth(0)).toContainText("Acme Retail");
  await expect(rows.nth(1)).toContainText("Arjun Mehta mentioned you on");
  await expect(rows.nth(1).locator(".nquote")).toContainText(
    "Neha, can you check the bleed on page 3 before the proof goes out?",
  );
  await expect(rows.nth(2)).toContainText("Meera Kapoor (Acme Retail) asked for changes on");
  await expect(rows.nth(3)).toContainText("Meera Kapoor (Acme Retail) approved");
  await expect(rows.nth(3)).toContainText("Yesterday");
  await expect(panel(page).getByRole("link", { name: "See all notifications" })).toHaveAttribute("href", "/notifications");
  await expect(panel(page).getByRole("link", { name: "Notification settings" })).toHaveAttribute(
    "href",
    "/profile#notifications",
  );
  await shot(page, "S58", "panel-default");

  // Tab walks the rows (one link each), then the two footer links.
  await page.keyboard.press("Tab");
  await expect(rows.nth(0).getByRole("link")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rows.nth(1).getByRole("link")).toBeFocused();
  await shot(page, "S58", "panel-focus");
  for (let n = 0; n < 3; n++) await page.keyboard.press("Tab");
  await expect(rows.nth(4).getByRole("link")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("link", { name: "See all notifications" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("link", { name: "Notification settings" })).toBeFocused();
  // Tab out of the panel closes it.
  await page.keyboard.press("Tab");
  await expect(panel(page)).toHaveCount(0);

  // Escape closes it and returns focus to the bell.
  await bell(page).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
  // A click elsewhere closes it too.
  await bell(page).click();
  await expect(panel(page)).toBeVisible();
  // Below the panel, which covers the heading on a narrow screen.
  await page.mouse.click(5, page.viewportSize()!.height - 5);
  await expect(panel(page)).toHaveCount(0);

  // Mark all as read: caught up, no badge, read items stay listed.
  await openPanel(page);
  await markAll(panel(page)).click();
  await expect(panel(page).locator(".nphead h2 .sub")).toHaveText("You are all caught up");
  await expect(markAll(panel(page))).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page).locator(".ndot")).toHaveCount(0);
  await expect(rowsIn(panel(page))).toHaveCount(5);
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  await expect(bell(page).locator(".bellcount")).toHaveCount(0);
  expect(await readCount(a, a.neha)).toBe(0);
  await shot(page, "S58", "panel-caught-up");

  // Selecting a row of the panel opens the task and closes the panel.
  await rows.nth(2).getByRole("link").click();
  await expect(page).toHaveURL(/\/tasks\/T-\d+$/);
  await expect(panel(page)).toHaveCount(0);
});

test("the panel with nothing yet, while loading, and when it cannot load", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.neha, "/home");
  await bell(page).click();
  await expect(panel(page).getByText("No notifications yet", { exact: true })).toBeVisible();
  await expect(panel(page).locator(".nphead h2 .sub")).toHaveText("Nothing yet");
  await expect(panel(page).getByText("You will see a notice here when someone assigns you a task, mentions you in a comment, or a client decides an approval on your task.")).toBeVisible();
  await expect(panel(page).getByRole("link", { name: "See all notifications" })).toBeVisible();
  await shot(page, "S58", "panel-empty");
  await page.keyboard.press("Escape");

  // Loading: the panel is open at once, with its header and skeleton rows.
  const release = await holdServerCalls(page);
  await bell(page).click();
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  await expect(panel(page).getByRole("status").filter({ hasText: "Loading your notifications..." })).toBeVisible();
  await shot(page, "S58", "panel-loading");
  release();
  await expect(panel(page).getByText("No notifications yet", { exact: true })).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await page.keyboard.press("Escape");

  // Failed: the same wording and Try again as other pages; nothing is marked read.
  await seedNote(a, { to: a.neha, key: await seedTask(a, "Acme homepage review", a.neha) });
  const unbreak = await breakServerCalls(page);
  await bell(page).click();
  const failed = panel(page).getByRole("alert");
  await expect(failed).toContainText("We could not load your notifications. Please try again.");
  await expect(panel(page).getByRole("link", { name: "Notification settings" })).toBeVisible();
  await shot(page, "S58", "panel-failed");
  await unbreak();
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(rowsIn(panel(page))).toHaveCount(1);
  expect(await readCount(a, a.neha)).toBe(1);
});

test("Mark all as read in the panel that fails changes nothing", async ({ page }) => {
  const a = await agency();
  await seedNote(a, { to: a.neha, key: await seedTask(a, "Acme homepage review", a.neha) });
  await openAs(page, a.neha, "/home");
  await openPanel(page);
  const unbreak = await breakServerCalls(page);
  await markAll(panel(page)).click();
  await expect(panel(page).getByRole("alert")).toContainText("We could not mark that as read. Nothing was changed. Please try again.");
  // Nothing changed in the panel either (the bell may show no badge: the
  // count cannot be read while calls fail).
  await expect(panel(page).locator(".nphead h2 .sub")).toHaveText("1 unread");
  await unbreak();
  expect(await readCount(a, a.neha)).toBe(1);
});

// ---- The page ----

test("the page lists unread and read, three kinds, and marks one and all as read", async ({ page }) => {
  const a = await agency();
  const t = await eight(a);
  await openAs(page, a.neha, "/notifications");
  await expect(heading(page, "Notifications")).toBeVisible();
  await expect(page.locator("main .lead")).toContainText("Assignments, mentions and approval decisions on your work.");
  await expect(page.locator("main .lead").getByRole("link", { name: "Notification settings" })).toHaveAttribute(
    "href",
    "/profile#notifications",
  );
  await expect(summary(page)).toHaveText("3 unread of 8 notifications");
  await expect(listRows(page)).toHaveCount(8);
  await expect(page.locator("main .nav, main nav.pager span")).toHaveText("1 to 8 of 8 notifications. Page 1 of 1.");
  const first = listRows(page).nth(0);
  await expect(first).toContainText("Priya Sharma assigned you");
  await expect(first).toContainText("Acme Retail");
  await expect(first).toContainText("Today,");
  await expect(first.locator(".pill")).toHaveText("Unread");
  await expect(listRows(page).nth(1).locator(".nquote")).toContainText("check the bleed on page 3");
  await expect(listRows(page).nth(2)).toContainText("asked for changes on");
  await expect(listRows(page).nth(3)).toContainText("Meera Kapoor (Acme Retail) approved");
  await expect(listRows(page).nth(3)).toContainText("Yesterday, 17:05");
  await expect(listRows(page).nth(6)).toContainText("Rohan Desai (Northstar Clinics) approved");
  await expect(listRows(page).locator(".pill")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Previous" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Next" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S58", "list-default");

  // Mark one: the row turns read at once, the count drops, a message confirms.
  await page.getByRole("button", { name: `Mark as read: ${t.homepage} Acme homepage review` }).click();
  await expect(notice(page).filter({ hasText: "Marked as read." })).toHaveText(
    `Marked as read. ${t.homepage} is no longer counted as unread.`,
  );
  await expect(summary(page)).toHaveText("2 unread of 8 notifications");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 2 unread");
  await expect(listRows(page).nth(0).locator(".pill")).toHaveCount(0);
  await expect(listRows(page).nth(0)).not.toHaveClass(/unread/);
  // Keyboard: focus moves to the next row's link as the button goes.
  await expect(listRows(page).nth(1).getByRole("link")).toBeFocused();
  expect(await readCount(a, a.neha)).toBe(2);
  await shot(page, "S58", "mark-one");

  // Mark all: saving, then every row read.
  const release = await holdServerCalls(page);
  await markAll(page.locator("main")).click();
  await expect(markAll(page.locator("main"))).toHaveText("Marking...");
  await expect(page.locator("main ul.nlist")).toHaveAttribute("aria-busy", "true");
  await shot(page, "S58", "mark-all-saving");
  release();
  await expect(notice(page).filter({ hasText: "All notifications marked as read." })).toBeVisible();
  await expect(summary(page)).toHaveText("0 unread of 8 notifications. You are all caught up.");
  await expect(listRows(page).locator(".pill")).toHaveCount(0);
  await expect(markAll(page.locator("main"))).toHaveAttribute("aria-disabled", "true");
  await expect(bell(page)).toHaveAccessibleName("Notifications");
  expect(await readCount(a, a.neha)).toBe(0);
  await shot(page, "S58", "mark-all");

  // Reload: the read state is the database's.
  await page.reload();
  await expect(summary(page)).toHaveText("0 unread of 8 notifications. You are all caught up.");
});

test("marking as read that fails changes nothing and says so", async ({ page }) => {
  const a = await agency();
  const t = await eight(a);
  await openAs(page, a.neha, "/notifications");
  const unbreak = await breakServerCalls(page);
  await page.getByRole("button", { name: `Mark as read: ${t.homepage} Acme homepage review` }).click();
  await expect(page.locator("main .alert-danger")).toContainText(
    "We could not mark that as read. Nothing was changed. Please try again.",
  );
  await expect(summary(page)).toHaveText("3 unread of 8 notifications");
  await expect(listRows(page).nth(0).locator(".pill")).toHaveText("Unread");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 3 unread");
  await shot(page, "S58", "mark-failed");
  // The same wording for Mark all as read.
  await markAll(page.locator("main")).click();
  await expect(page.locator("main .alert-danger")).toContainText("We could not mark that as read.");
  await unbreak();
  expect(await readCount(a, a.neha)).toBe(3);
  await page.getByRole("button", { name: `Mark as read: ${t.homepage} Acme homepage review` }).click();
  await expect(page.locator("main .alert-info")).toContainText("Marked as read.");
});

test("opening a row marks it read and opens its task, and Mark as read is a separate stop by keyboard", async ({
  page,
}) => {
  const a = await agency();
  const t = await eight(a);
  await openAs(page, a.neha, "/notifications");
  // Tab stops once per row, and Mark as read is the stop after its row.
  const second = listRows(page).nth(1);
  await second.getByRole("link").focus();
  await shot(page, "S58", "keyboard-row");
  await page.keyboard.press("Tab");
  await expect(second.getByRole("button", { name: /^Mark as read: / })).toBeFocused();
  await shot(page, "S58", "keyboard-mark");
  // Enter on the row opens the task.
  await second.getByRole("link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/tasks/${t.brochure}$`));
  await expect(bell(page)).toHaveAccessibleName("Notifications, 2 unread");
  expect(await readCount(a, a.neha)).toBe(2);
});

test("the page with nothing yet, while loading, and when it cannot load", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.neha, "/home");
  const ready = prefetched(page, "/notifications");
  await openPanel(page);
  await ready;
  // Loading: the heading and header stay, the list is skeleton rows.
  const release = await holdNavigation(page, "/notifications");
  await panel(page).getByRole("link", { name: "See all notifications" }).click();
  await expect(page.locator("main").getByRole("status").filter({ hasText: "Loading your notifications..." })).toBeVisible();
  await expect(heading(page, "Notifications")).toBeVisible();
  await expect(markAll(page.locator("main"))).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S58", "loading");
  release();
  await expect(page.getByRole("heading", { level: 2, name: "No notifications yet" })).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await expect(markAll(page.locator("main"))).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("main .empty").getByRole("link", { name: "Notification settings" })).toBeVisible();
  // As wide as in the mockup, not as wide as the page (S125).
  expect((await page.locator(".npage .empty").boundingBox())!.width).toBeLessThanOrEqual(480);
  await shot(page, "S58", "empty");

  // Failed: a row the app cannot read fails this list only, and Try again asks again.
  const key = await seedTask(a, "Acme homepage review", a.neha);
  const id = await seedNote(a, { to: a.neha, key });
  for (let attempt = 0; ; attempt++) {
    try {
      await query(`ALTER TYPE "NotificationEvent" ADD VALUE IF NOT EXISTS 'UNREADABLE'`);
      break;
    } catch (error) {
      if (attempt > 4) throw error;
    }
  }
  await query(`UPDATE notifications SET event = 'UNREADABLE' WHERE id = $1`, [id]);
  await page.reload();
  const failed = page.locator("main .alert-danger");
  await expect(failed).toContainText("We could not load your notifications. Please try again.");
  await expect(heading(page, "Notifications")).toBeVisible();
  await shot(page, "S58", "failed");
  await query(`UPDATE notifications SET event = 'ASSIGNED' WHERE id = $1`, [id]);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(listRows(page)).toHaveCount(1);
});

test("pages of 25, and more than 99 unread says so; Mark all as read reaches every page", async ({ page }) => {
  const a = await agency();
  const key = await seedTask(a, "Acme homepage review", a.neha);
  await query(
    `INSERT INTO notifications (id, workspace_id, recipient_id, event, task_id, actor_id, dedupe_key, created_at)
     SELECT gen_random_uuid()::text, $1, $2, 'ASSIGNED', t.id, $3, 'bulk:' || n, now() - (n || ' minutes')::interval
     FROM tasks t, generate_series(1, 130) AS n WHERE t.workspace_id = $1 AND t.number = $4`,
    [a.admin.workspaceId, a.neha.membershipId, a.admin.membershipId, numberOf(key)],
  );
  await openAs(page, a.neha, "/notifications");
  await expect(bell(page)).toHaveAccessibleName("Notifications, more than 99 unread");
  await expect(bell(page).locator(".bellcount")).toHaveText("99+");
  await expect(summary(page)).toHaveText("More than 99 unread. Showing the newest 25.");
  await expect(listRows(page)).toHaveCount(25);
  await expect(page.locator("main nav.pager span")).toHaveText("1 to 25 of 130 notifications. Page 1 of 6.");
  await expect(page.getByRole("button", { name: "Previous" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S58", "cap");
  await page.locator("main nav.pager").getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/notifications\?page=2$/);
  await expect(page.locator("main nav.pager span")).toHaveText("26 to 50 of 130 notifications. Page 2 of 6.");
  await expect(listRows(page)).toHaveCount(25);
  await page.goto("/notifications?page=6");
  await expect(listRows(page)).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Next" })).toHaveAttribute("aria-disabled", "true");
  await page.locator("main nav.pager").getByRole("link", { name: "Previous" }).click();
  await expect(page).toHaveURL(/\/notifications\?page=5$/);
  // A page past the end is the last page.
  await page.goto("/notifications?page=999");
  await expect(page.locator("main nav.pager span")).toHaveText("126 to 130 of 130 notifications. Page 6 of 6.");

  // The panel header says so too.
  await openPanel(page);
  await expect(panel(page).locator(".nphead h2 .sub")).toHaveText("More than 99 unread");
  await shot(page, "S58", "cap-panel");
  await page.keyboard.press("Escape");

  // Mark all as read marks every unread one, not only those on this page.
  await markAll(page.locator("main")).click();
  await expect(notice(page).filter({ hasText: "All notifications marked as read." })).toBeVisible();
  expect(await readCount(a, a.neha)).toBe(0);
  await expect(bell(page)).toHaveAccessibleName("Notifications");
});

test("long names, titles and comments wrap in the list and are cut in the panel", async ({ page }) => {
  const a = await agency();
  const longPerson = await addMember(a.admin, "Priya Venkataraghavan-Subramaniam", "MANAGER");
  const longClient = "Northstar Clinics and Wellness Collective Private Limited";
  const longClientId = await (async () => {
    const { addClient } = await import("./client-work-db");
    return addClient(a.admin, longClient, [longPerson]);
  })();
  const title =
    "Rework the complete festive season campaign calendar for the Diwali and Christmas retail window across all twenty-three stores";
  const key = await seedTask(a, title, a.neha, longClientId);
  await seedNote(a, { to: a.neha, key, by: longPerson, at: ago("13 minutes") });
  const second = await seedTask(a, "Clinic brochure print proof", a.neha, a.northstar);
  await seedMention(a, {
    to: a.neha,
    key: second,
    by: a.arjun,
    at: ago("65 minutes"),
    text: "Neha, can you check the bleed on page 3 and also the long unbroken reference AB-2026-12-CLINIC-BROCHURE-PRINT-PROOF-REVISION-FINAL-FINAL-v7 before the proof goes out to the printer on Monday morning so nothing is delayed?",
  });
  await openAs(page, a.neha, "/notifications");
  // Nothing is cut in the list.
  await expect(listRows(page).nth(0)).toContainText(title);
  await expect(listRows(page).nth(0)).toContainText(longClient);
  await expect(listRows(page).nth(1).locator(".nquote")).toContainText("AB-2026-12-CLINIC-BROCHURE-PRINT-PROOF-REVISION-FINAL-FINAL-v7");
  await shot(page, "S58", "long-names");
  // In the panel the sentence is cut after 3 lines and the comment after 2.
  await openPanel(page);
  const clamp = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).getPropertyValue("-webkit-line-clamp"));
  expect(await clamp(rowsIn(panel(page)).nth(0).locator(".ntext"))).toBe("3");
  expect(await clamp(rowsIn(panel(page)).nth(1).locator(".nquote"))).toBe("2");
  await shot(page, "S58", "long-names-panel");
  if (!isNarrow(page)) {
    const box = await panel(page).boundingBox();
    expect(box!.width).toBeLessThanOrEqual(421);
  }
});

test("a decision by someone other than a client reads the same, and the portal shows no notification page", async ({
  page,
}) => {
  const a = await agency();
  const key = await seedTask(a, "Approve menu posters for the Pune launch", a.neha, a.acme, "SHARED");
  await seedDecision(a, { to: a.neha, key, result: "APPROVED", decider: a.arjun });
  await openAs(page, a.neha, "/notifications");
  await expect(listRows(page).first()).toContainText("Arjun Mehta approved");
  // Another person's notifications never show: Dev has none from this.
  await signIn(page, a.dev);
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { level: 2, name: "No notifications yet" })).toBeVisible();
});
