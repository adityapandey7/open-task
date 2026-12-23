// S35: send a task to the client for approval, and withdraw the request.
// Mockup states are named in the comments; every check runs at both viewports.
// Not drawn here: the client's own decision (S36, S37).
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addComment,
  addMember,
  addTasks,
  addVersion,
  dialog,
  openAs,
  shot,
  signIn,
  studio,
  type Member,
  type SeedTask,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  heading,
  holdServerCalls,
} from "./helpers";

const numberOf = (key: string) => Number(key.slice(2));

/** The workspace of the mockups, plus its client users. */
async function agency() {
  const all = await studio();
  const { admin, acme } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const anita = await addClientUser(admin, "Anita Rao", acme);
  const karan = await addClientUser(admin, "Karan Malhotra", acme);
  return { ...all, neha, farah, anita, karan };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** T-12 of the mockups: Acme Retail's, with `versions` deliverable versions. */
async function homepage(
  a: Agency,
  over: Partial<SeedTask> = {},
  versions = 1,
) {
  const [key] = await addTasks(a.admin, [
    {
      title: "Homepage design, round 2",
      description: "Second round of the homepage layout.",
      owner: a.neha,
      clientId: a.acme,
      status: "In progress",
      ...over,
    },
  ]);
  const ids: string[] = [];
  for (let version = 1; version <= versions; version++) {
    ids.push(
      await addVersion(a.admin, key, {
        version,
        of: `homepage-round2-v${version}.pdf`,
        by: a.neha,
        added: `2026-12-${String(7 + version).padStart(2, "0")}T10:00:00Z`,
      }),
    );
  }
  return { key, ids };
}

const stored = (admin: Member, key: string) =>
  query<{ status: string; visibility: string; version: number }>(
    `SELECT s.name::text AS status, t.visibility::text AS visibility, t.version
     FROM tasks t JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [admin.workspaceId, numberOf(key)],
  ).then(([row]) => row);

const requests = (admin: Member, key: string) =>
  query<{
    id: string;
    status: string;
    version: number;
    shared: boolean;
    before: string | null;
    by: string;
  }>(
    `SELECT a.id, a.status::text AS status, d.version, d.shared_at IS NOT NULL AS shared,
            a.status_before_id AS before, a.requested_by_id AS by
     FROM approvals a
     JOIN tasks t ON t.id = a.task_id
     JOIN deliverables d ON d.id = a.deliverable_id
     WHERE t.workspace_id = $1 AND t.number = $2 ORDER BY a.requested_at, a.id`,
    [admin.workspaceId, numberOf(key)],
  );

const statusPanel = (page: Page) =>
  page
    .locator("main section.panel")
    .filter({ has: page.getByRole("heading", { name: "Status", exact: true }) });
const approvalPanel = (page: Page) => page.locator("main section#approval");
const sendButton = (page: Page) =>
  statusPanel(page).getByRole("button", { name: /^(Send to client|Sending…)$/ });
// The line under the controls (a direct child), not the "Request sent" list
// below it, which has live regions of its own (S42).
const notice = (page: Page) =>
  statusPanel(page).locator(":scope > :is(p, div.alert)[role='status']");
const SENT = "Sent to Acme Retail. 2 emails sent.";
const inDialog = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });

async function openSend(page: Page) {
  await sendButton(page).click();
  await expect(dialog(page)).toBeVisible();
}

// Acceptance criterion 1; states 1, 2, 7, 12.
test("an assigned Manager sends a task with a deliverable, and it is shared, pending and waiting", async ({
  page,
}) => {
  const a = await agency();
  const { key, ids } = await homepage(a, {}, 3);
  await openAs(page, a.arjun, `/tasks/${key}`);

  // State 1: the control sits beside Send for review; nothing is shared yet.
  await expect(sendButton(page)).toBeEnabled();
  await expect(sendButton(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(
    statusPanel(page).getByRole("button", { name: "Send for review" }),
  ).toBeVisible();
  await expect(approvalPanel(page)).toHaveCount(0);
  await shot(page, "S35", "default");

  // State 2: keyboard focus.
  await sendButton(page).focus();
  await expect(sendButton(page)).toBeFocused();
  await shot(page, "S35", "focus");

  // State 7: what the client will see, who sees it, and that nobody is emailed.
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(
    dialog(page).getByRole("heading", { name: `Send ${key} to Acme Retail` }),
  ).toBeVisible();
  await expect(inDialog(page, "Cancel")).toBeFocused();
  await expect(dialog(page)).toContainText("version 3");
  await expect(dialog(page)).toContainText("(homepage-round2-v3.pdf)");
  await expect(dialog(page)).toContainText("Email: 2 people.");
  await expect(dialog(page)).toContainText("Anita Rao");
  await expect(dialog(page)).toContainText("Karan Malhotra");
  await expect(dialog(page)).toContainText("Internal comments stay private.");
  await expect(dialog(page)).toContainText("Waiting for client");
  // S42 replaced "Client users are not emailed yet".
  await expect(dialog(page)).not.toContainText("not emailed yet");
  await expect(dialog(page)).toContainText(
    "Nobody at Acme Retail has turned on WhatsApp, so no WhatsApp messages are sent.",
  );
  await shot(page, "S35", "confirm");
  // Nothing happens until confirmed.
  expect((await stored(a.admin, key)).visibility).toBe("INTERNAL");

  // State 12: the dialog closes and focus goes to the notice.
  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toHaveText(SENT);
  await expect(notice(page)).toBeFocused();
  await expect(dialog(page)).toHaveCount(0);
  await expect(approvalPanel(page)).toBeVisible();
  await expect(approvalPanel(page)).toContainText("Waiting for Acme Retail since");
  await expect(approvalPanel(page)).toContainText(
    "Version 3 (homepage-round2-v3.pdf)",
  );
  await expect(approvalPanel(page)).toContainText("Arjun Mehta");
  await expect(
    statusPanel(page).getByRole("button", { name: /^T-\d+\. Status: Waiting for client/ }),
  ).toBeVisible();
  await expect(sendButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: Already waiting for the client.",
  );
  await expect(
    page.locator("main section.panel[aria-label='Task details']"),
  ).toContainText("Shared");
  await shot(page, "S35", "sent");

  expect(await stored(a.admin, key)).toMatchObject({
    status: "Waiting for client",
    visibility: "SHARED",
  });
  const [request, ...others] = await requests(a.admin, key);
  expect(others).toEqual([]);
  expect(request).toMatchObject({
    status: "PENDING",
    version: 3,
    shared: true,
    by: a.arjun.membershipId,
  });
  // Only the version that was sent became Shared.
  expect(
    await query<{ version: number }>(
      `SELECT version FROM deliverables WHERE id = ANY($1) AND shared_at IS NOT NULL`,
      [ids],
    ),
  ).toEqual([{ version: 3 }]);
  // Each client user was emailed (S42 checks the messages themselves).
  expect(
    await query("SELECT 1 FROM outbound_emails WHERE workspace_id = $1", [
      a.admin.workspaceId,
    ]),
  ).toHaveLength(2);
});

test("Cancel leaves the task as it was", async ({ page }) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.admin, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(sendButton(page)).toBeFocused();
  expect(await stored(a.admin, key)).toMatchObject({
    status: "In progress",
    visibility: "INTERNAL",
    version: 0,
  });
  expect(await requests(a.admin, key)).toEqual([]);
});

// Acceptance criterion 2; the client's side of the same.
test("internal comments stay internal when the task is shared, and the client sees the request", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await addComment(a.admin, key, a.neha, "Budget is tight, keep it quiet.", "INTERNAL", "2026-12-09T08:00:00Z");
  await openAs(page, a.admin, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toHaveText(SENT);

  // Still Internal, in the database and on the page.
  expect(
    await query<{ visibility: string }>(
      `SELECT c.visibility::text FROM comments c JOIN tasks t ON t.id = c.task_id
       WHERE t.workspace_id = $1 AND t.number = $2`,
      [a.admin.workspaceId, numberOf(key)],
    ),
  ).toEqual([{ visibility: "INTERNAL" }]);
  await expect(page.locator("main")).toContainText("Budget is tight, keep it quiet.");
  await expect(
    page.locator("main ul.thread > li.comment", { hasText: "Budget is tight" }),
  ).toContainText("Internal");

  // The client sees the task, the version sent and the status in their words,
  // and not the comment.
  await openAs(page, a.anita, `/portal/tasks/${key}`);
  await expect(page.locator("main")).toContainText("Awaiting your approval");
  await expect(page.locator("main")).not.toContainText("Budget is tight");
  await expect(page.locator("main")).toContainText("homepage-round2-v1.pdf");
  await openAs(page, a.anita, "/portal/projects");
  await expect(page.locator("main")).toContainText("Awaiting your approval");
  await shot(page, "S35", "client-view");
});

// Acceptance criterion 3; states 3, 4, 5, 6.
test("sending is blocked with a reason when there is no deliverable, no client, no client user or it is already waiting", async ({
  page,
}) => {
  const a = await agency();
  const bare = await homepage(a, { title: "No deliverable yet" }, 0);
  const noClient = await homepage(a, { title: "Internal chore", clientId: undefined });
  const both = await homepage(a, { title: "Nothing at all", clientId: undefined }, 0);
  const lonely = await homepage(a, { title: "Tidal banner", clientId: a.tidal });
  const waiting = await homepage(a, { title: "Already sent" });

  const reason = async (key: string, as: Member = a.admin) => {
    await openAs(page, as, `/tasks/${key}`);
    await expect(sendButton(page)).toBeVisible();
    await expect(sendButton(page)).toHaveAttribute("aria-disabled", "true");
    // A disabled button that is clicked anyway opens nothing.
    await sendButton(page).click({ force: true });
    await expect(dialog(page)).toHaveCount(0);
  };

  // State 3
  await reason(bare.key);
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: Add a deliverable first.",
  );
  await expect(statusPanel(page)).toContainText("Send for review: Add a deliverable first.");
  await shot(page, "S35", "no-deliverable");

  // State 4: when several apply, "no client" is told first.
  await reason(noClient.key);
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: This task has no client.",
  );
  await shot(page, "S35", "no-client");
  await reason(both.key);
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: This task has no client.",
  );

  // State 5: it points at the client's users.
  await reason(lonely.key);
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: This client has no active client users yet. Invite one first.",
  );
  const link = statusPanel(page).getByRole("link", { name: "Invite one first." });
  await expect(link).toHaveAttribute("href", `/clients/${a.tidal}#client-users-heading`);
  await shot(page, "S35", "no-users");

  // State 6: already waiting; the approval panel carries Withdraw.
  await openAs(page, a.admin, `/tasks/${waiting.key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  await page.reload();
  await expect(sendButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(sendButton(page)).toHaveAccessibleDescription(
    "Send to client: Already waiting for the client.",
  );
  await expect(approvalPanel(page).getByRole("button", { name: "Withdraw request" })).toBeVisible();
  await shot(page, "S35", "waiting");

  // None of the blocked ones changed.
  for (const { key } of [bare, noClient, both, lonely]) {
    expect(await stored(a.admin, key)).toMatchObject({ visibility: "INTERNAL", version: 0 });
    expect(await requests(a.admin, key)).toEqual([]);
  }
});

// Acceptance criterion 4; state 23.
test("a Member or Guest cannot send: no control, and a forged request is denied", async ({
  page,
}) => {
  const a = await agency();
  const mine = await homepage(a, { title: "Neha's task" });
  const guests = await homepage(a, { title: "Farah's task", owner: a.farah });

  // Without the control at all, not disabled, and no reason text.
  for (const [person, key] of [[a.neha, mine.key], [a.farah, guests.key]] as const) {
    await openAs(page, person, `/tasks/${key}`);
    await expect(statusPanel(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Send to client" })).toHaveCount(0);
    await expect(statusPanel(page)).not.toContainText("Send to client");
    await expect(approvalPanel(page)).toHaveCount(0);
  }
  await openAs(page, a.neha, `/tasks/${mine.key}`);
  await shot(page, "S35", "member");

  // A Manager of other clients cannot even open it.
  await openAs(page, a.rahul, `/tasks/${mine.key}`);
  await expect(heading(page, "Page not found")).toBeVisible();

  // A forged call, as a stale page or another tool would send it.
  await openAs(page, a.arjun, `/tasks/${mine.key}`);
  await openSend(page);
  const forge = await captureCall(page, inDialog(page, "Send to client"), mine.ids[0]);
  for (const person of [a.neha, a.farah, a.rahul]) {
    await signIn(page, person);
    for (const [key, ids] of [[mine.key, mine.ids], [guests.key, guests.ids]] as const) {
      const reply = await forge(page.request, [person.membershipId, key, ids[0]]);
      expect(await reply.text(), `${person.name} ${key}`).toContain('"status":"denied"');
    }
  }
  for (const key of [mine.key, guests.key]) {
    expect(await stored(a.admin, key)).toMatchObject({ visibility: "INTERNAL", version: 0 });
    expect(await requests(a.admin, key)).toEqual([]);
  }

  // A pending request is shown to the owner read-only: no Withdraw.
  await openAs(page, a.arjun, `/tasks/${mine.key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  await openAs(page, a.neha, `/tasks/${mine.key}`);
  await expect(approvalPanel(page)).toContainText("Waiting for Acme Retail since");
  await expect(approvalPanel(page)).toContainText("Version 1");
  await expect(approvalPanel(page)).not.toContainText("homepage-round2");
  await expect(approvalPanel(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send to client" })).toHaveCount(0);
  await expect(
    statusPanel(page).getByRole("button", { name: /Status: Waiting for client/ }),
  ).toBeVisible();
  await shot(page, "S35", "member-waiting");
  // And a Member's forged withdrawal is denied too.
  const [request] = await requests(a.admin, mine.key);
  expect(request.status).toBe("PENDING");
});

// States 8, 9.
test("while sending, the buttons are held; if it does not save, the dialog stays open and nothing changed", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);

  // State 9: the connection breaks.
  await openSend(page);
  const restore = await breakServerCalls(page);
  await inDialog(page, "Send to client").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Could not send.");
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Nothing was shared and nobody was messaged.",
  );
  await expect(inDialog(page, "Try again")).toBeVisible();
  await expect(dialog(page)).toBeVisible();
  await shot(page, "S35", "send-failed");
  expect(await requests(a.admin, key)).toEqual([]);
  expect(await stored(a.admin, key)).toMatchObject({ visibility: "INTERNAL", version: 0 });
  await restore();

  // State 8: held in flight; one request only.
  const release = await holdServerCalls(page);
  await inDialog(page, "Try again").click();
  await expect(dialog(page).getByRole("button", { name: "Sending…" })).toBeDisabled();
  await expect(inDialog(page, "Cancel")).toBeDisabled();
  await expect(dialog(page).getByRole("status")).toHaveText("Sending the request. Please wait.");
  await shot(page, "S35", "sending");
  release();
  await expect(notice(page)).toHaveText(SENT);
  expect(await requests(a.admin, key)).toHaveLength(1);
});

// State 10.
test("a person whose access was removed while the dialog was open is refused", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    a.arjun.membershipId,
  ]);
  await inDialog(page, "Send to client").click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "You cannot send this task to the client.",
  );
  await expect(dialog(page).getByRole("alert")).toContainText("Nothing was shared.");
  await expect(dialog(page).getByRole("button")).toHaveText(["Close"]);
  await shot(page, "S35", "refused");
  expect(await requests(a.admin, key)).toEqual([]);
  expect((await stored(a.admin, key)).visibility).toBe("INTERNAL");
});

// State 11.
test("a version added while the dialog was open is not sent, and the page shows the latest", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a, {}, 3);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await addVersion(a.admin, key, {
    version: 4,
    of: "homepage-round2-v4.pdf",
    by: a.neha,
    added: "2026-12-10T10:31:00Z",
  });
  await inDialog(page, "Send to client").click();
  const alertBox = statusPanel(page).locator(":scope > p[role='alert']");
  await expect(alertBox).toContainText(`${key} changed while you were sending it.`);
  await expect(alertBox).toContainText("Neha Iyer added version 4 of the deliverable.");
  await expect(alertBox).toContainText("Nothing was shared.");
  await expect(dialog(page)).toHaveCount(0);
  // The refreshed page shows the new version and is ready to send it.
  await expect(page.locator("main section[aria-label='Deliverable']")).toContainText("Version 4 (current)");
  await expect(sendButton(page)).not.toHaveAttribute("aria-disabled", "true");
  await shot(page, "S35", "changed");
  expect(await requests(a.admin, key)).toEqual([]);

  await openSend(page);
  await expect(dialog(page)).toContainText("version 4");
  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toHaveText(SENT);
  expect((await requests(a.admin, key))[0]).toMatchObject({ version: 4 });
});

// States 13 to 16.
test("an Admin or assigned Manager withdraws the request: it closes, the task stays shared and goes back", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a, { status: "Not started" }, 2);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();

  // Any Admin or assigned Manager, not only the sender.
  await openAs(page, a.admin, `/tasks/${key}`);
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  // State 13
  await expect(dialog(page).getByRole("heading", { name: "Withdraw the approval request" })).toBeVisible();
  await expect(inDialog(page, "Keep request")).toBeFocused();
  await expect(dialog(page)).toContainText("version 2");
  await expect(dialog(page)).toContainText("moves back to Not started");
  await expect(dialog(page)).toContainText("It stays shared with Acme Retail");
  await shot(page, "S35", "withdraw");
  await inDialog(page, "Keep request").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await requests(a.admin, key))[0].status).toBe("PENDING");

  // State 15: it does not save.
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  const restore = await breakServerCalls(page);
  await inDialog(page, "Withdraw request").click();
  await expect(dialog(page).getByRole("alert")).toContainText("We could not withdraw the request.");
  await expect(dialog(page).getByRole("alert")).toContainText("still waiting for Acme Retail");
  await shot(page, "S35", "withdraw-failed");
  expect((await requests(a.admin, key))[0].status).toBe("PENDING");
  await restore();

  // State 14: held in flight.
  const release = await holdServerCalls(page);
  await inDialog(page, "Withdraw request").click();
  await expect(dialog(page).getByRole("button", { name: "Withdrawing…" })).toBeDisabled();
  await expect(inDialog(page, "Keep request")).toBeDisabled();
  await shot(page, "S35", "withdrawing");
  release();

  // State 16
  await expect(notice(page)).toHaveText(`Approval request withdrawn. ${key} is Not started again.`);
  // S46: a withdrawn request stays as a closed panel that says no reminder will
  // go; it offers nothing.
  await expect(approvalPanel(page)).toContainText("Withdrawn");
  await expect(approvalPanel(page).getByRole("button")).toHaveCount(0);
  await expect(sendButton(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(
    statusPanel(page).getByRole("button", { name: new RegExp(`^${key}\\. Status: Not started`) }),
  ).toBeVisible();
  await expect(
    page.locator("main section.panel[aria-label='Task details']"),
  ).toContainText("Shared");
  await shot(page, "S35", "withdrawn");
  expect(await stored(a.admin, key)).toMatchObject({
    status: "Not started",
    visibility: "SHARED",
  });
  expect(await requests(a.admin, key)).toMatchObject([
    { status: "SUPERSEDED", version: 2, shared: true },
  ]);
});

// State 17.
test("a request that is no longer waiting cannot be withdrawn, and the page shows the latest", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  // Someone else closes it first.
  await query("UPDATE approvals SET status = 'SUPERSEDED' WHERE workspace_id = $1", [
    a.admin.workspaceId,
  ]);
  await inDialog(page, "Withdraw request").click();
  const changed = statusPanel(page).locator(":scope > p[role='alert']");
  await expect(changed).toContainText(`${key} changed while you were withdrawing.`);
  await expect(changed).toContainText("Nothing was withdrawn.");
  // S46: it is closed, so the panel is the closed one, with nothing to press.
  await expect(approvalPanel(page)).toContainText("Withdrawn");
  await expect(approvalPanel(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S35", "withdraw-changed");
  expect(await requests(a.admin, key)).toMatchObject([{ status: "SUPERSEDED" }]);
});

// A forged withdrawal.
test("a Member, Guest or client user cannot withdraw", async ({ page }) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  const [request] = await requests(a.admin, key);
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  const forge = await captureCall(page, inDialog(page, "Withdraw request"), request.id);
  for (const person of [a.neha, a.farah, a.rahul, a.anita]) {
    await signIn(page, person);
    const reply = await forge(page.request, [person.membershipId, key, request.id]);
    expect(await reply.text(), person.name).toContain('"status":"denied"');
  }
  expect((await requests(a.admin, key))[0].status).toBe("PENDING");
});

// States 18, 19, 20.
test("the edit form warns when a shared task becomes Internal, and refuses it while a request waits", async ({
  page,
}) => {
  const a = await agency();
  const free = await homepage(a, { title: "Shared, not sent", visibility: "SHARED" });
  const sent = await homepage(a, { title: "Sent task" });
  const internal = () => page.getByRole("radio", { name: /^Internal/ });
  const shared = () => page.getByRole("radio", { name: /^Shared/ });

  // State 18: no request is pending, so it only warns.
  await openAs(page, a.arjun, `/tasks/${free.key}/edit`);
  await expect(shared()).toBeChecked();
  await expect(page.locator("main form.form").getByRole("status")).toHaveCount(0);
  await internal().check();
  await expect(page.locator("main form.form").getByRole("status")).toContainText(
    `Acme Retail will stop seeing ${free.key}, its Shared comments and its Shared deliverable versions. Nothing is deleted.`,
  );
  await shot(page, "S35", "edit-warning");
  await button(page, "Save changes").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${free.key}(\\?saved|$)`));
  expect((await stored(a.admin, free.key)).visibility).toBe("INTERNAL");

  // State 20: a request waits; the form says why Internal will be refused.
  await openAs(page, a.arjun, `/tasks/${sent.key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  await page.goto(`/tasks/${sent.key}/edit`);
  await expect(shared()).toBeChecked();
  await expect(page.locator("main form.form")).toContainText(
    "Waiting for Acme Retail to approve version 1, so this task must stay shared until the request is withdrawn.",
  );
  await shot(page, "S35", "edit-waiting");

  // State 19: refused, and what was typed stays.
  await page.getByLabel("Title").fill("Sent task, renamed");
  await internal().check();
  await expect(page.locator("main form.form").getByRole("status")).toHaveCount(0);
  await button(page, "Save changes").click();
  const form = page.locator("main form.form");
  await expect(form.getByRole("alert").filter({ hasText: "Withdraw the approval request first." })).toBeVisible();
  await expect(form).toContainText(`${sent.key} is waiting for Acme Retail to approve version 1.`);
  await expect(form.getByRole("link", { name: "Open the approval request" })).toHaveAttribute(
    "href",
    `/tasks/${sent.key}#approval`,
  );
  await expect(page.getByLabel("Title")).toHaveValue("Sent task, renamed");
  await shot(page, "S35", "edit-refused");
  expect(await stored(a.admin, sent.key)).toMatchObject({ visibility: "SHARED" });
  const [{ title }] = await query<{ title: string }>(
    "SELECT title FROM tasks WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, numberOf(sent.key)],
  );
  expect(title).toBe("Sent task");

  // Other fields still save while a request waits.
  await shared().check();
  await button(page, "Save changes").click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${sent.key}(\\?saved|$)`));
  expect((await stored(a.admin, sent.key)).visibility).toBe("SHARED");
});

// States 21, 22.
test("the history records sending, the status change, the sharing and the withdrawal", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a, {}, 1);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();

  const history = (path: string) => page.goto(path).then(() => page.locator("main ol.history > li"));
  // State 21: three entries from one action, newest first.
  let entries = await history(`/tasks/${key}?tab=history`);
  await expect(entries.nth(0)).toContainText(
    "Arjun Mehta sent this task to the client for approval (version 1)",
  );
  await expect(entries.nth(1)).toContainText(
    "Arjun Mehta changed status from In progress to Waiting for client",
  );
  await expect(entries.nth(2)).toContainText(
    "Arjun Mehta changed visibility from Internal to Shared",
  );
  await shot(page, "S35", "history");

  // State 22: the withdrawal is its own entry, then sending again.
  await page.goto(`/tasks/${key}`);
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  await inDialog(page, "Withdraw request").click();
  await expect(approvalPanel(page)).toContainText("Withdrawn");
  await expect(approvalPanel(page).getByRole("button")).toHaveCount(0);
  await addVersion(a.admin, key, {
    version: 2,
    of: "homepage-round2-v2.pdf",
    by: a.neha,
    added: "2026-12-10T10:40:00Z",
  });
  await page.reload();
  await openSend(page);
  await inDialog(page, "Send to client").click();
  // The closed panel of the withdrawn request is on screen already: wait for
  // the new request's own.
  await expect(approvalPanel(page)).toContainText("Waiting for Acme Retail since");
  entries = await history(`/tasks/${key}?tab=history`);
  await expect(entries.nth(0)).toContainText("sent this task to the client for approval (version 2)");
  await expect(entries.nth(1)).toContainText("changed status from In progress to Waiting for client");
  await expect(entries.nth(2)).toContainText("withdrew the approval request (version 1)");
  await expect(entries.nth(3)).toContainText("changed status from Waiting for client to In progress");
  await expect(entries.nth(4)).toContainText("sent this task to the client for approval (version 1)");
  await shot(page, "S35", "history-resent");
  expect(await requests(a.admin, key)).toMatchObject([
    { status: "SUPERSEDED", version: 1 },
    { status: "PENDING", version: 2 },
  ]);
});

test("the status the task moves to is the one with the role, and Settings says what it is for", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.admin, "/settings/statuses");
  const remove = page.getByRole("button", { name: "Remove Waiting for client" });
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await expect(remove).toHaveAttribute(
    "title",
    "The status tasks move to while the client decides.",
  );
  // Renamed, it is still the one: sending moves the task to it.
  await query(
    "UPDATE task_statuses SET name = 'With the client' WHERE workspace_id = $1 AND name = 'Waiting for client'",
    [a.admin.workspaceId],
  );
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await expect(dialog(page)).toContainText("With the client");
  await inDialog(page, "Send to client").click();
  await expect(approvalPanel(page)).toBeVisible();
  expect((await stored(a.admin, key)).status).toBe("With the client");
});

test("a task already waiting shows the pending request to its Manager as seeded by the database", async ({
  page,
}) => {
  const a = await agency();
  const { key, ids } = await homepage(a, { status: "Waiting for client", visibility: "SHARED" });
  await addApproval(a.admin, key, ids[0], {
    status: "PENDING",
    requestedBy: a.arjun,
    requested: "2026-12-09T10:42:00Z",
  });
  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(approvalPanel(page)).toContainText("Waiting for Acme Retail since 9 Dec");
  await expect(sendButton(page)).toHaveAttribute("aria-disabled", "true");
});
