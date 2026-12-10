// S12 and S13: forged calls, guessed addresses and access that ends mid-visit.
import { expect, test } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  dialog,
  openAs,
  signIn,
  studio,
} from "./client-work-db";
import {
  button,
  captureCall,
  expectNoSidewaysScroll,
  heading,
} from "./helpers";

const stored = (workspaceId: string) =>
  query<{ row: string }>(
    `SELECT 'c:' || name::text AS row FROM client_companies WHERE workspace_id = $1
     UNION ALL SELECT 'p:' || name::text FROM projects WHERE workspace_id = $1
     UNION ALL SELECT 'm:' || client_id || ':' || membership_id
       FROM client_managers WHERE workspace_id = $1
     ORDER BY 1`,
    [workspaceId],
  );

test("forged calls from outside the permission change nothing", async ({
  page,
}) => {
  const mine = await studio();
  const theirs = await studio();
  await addProject(mine.admin, mine.acme, "Launch");

  await openAs(page, mine.admin, "/clients");
  await button(page, "New client").click();
  await page.getByLabel("Client name").fill("Forged");
  const create = await captureCall(page, "Create client");
  await openAs(page, mine.admin, "/clients");
  await button(page, "Edit: Acme Retail").click();
  const edit = await captureCall(page, "Save changes");
  await openAs(page, mine.admin, `/clients/${mine.acme}`);
  await button(page, "Add project").click();
  await page.getByLabel("Project name").fill("Forged");
  const add = await captureCall(
    page,
    dialog(page).getByRole("button", { name: "Add project", exact: true }),
  );
  const before = await stored(mine.admin.workspaceId);
  const reply = async (call: typeof add, args: unknown[]) =>
    (await call(page.request, args)).text();

  // Another workspace's Admin, with these ids.
  await signIn(page, theirs.admin);
  const other = theirs.admin.membershipId;
  expect(await reply(edit, [other, mine.acme, "Taken", []])).toContain(
    '"status":"gone"',
  );
  expect(await reply(add, [other, mine.acme, "Taken"])).toContain(
    '"status":"denied"',
  );
  // Their own client, with a Manager from here.
  expect(
    await reply(create, [other, "Poached", [mine.arjun.membershipId]]),
  ).toContain('"field":"managers"');
  // Claiming to be on this workspace's screen.
  expect(
    await reply(edit, [mine.admin.membershipId, mine.acme, "Taken", []]),
  ).toContain('"status":"stale"');

  // The assigned Manager may add projects but never edit the client.
  await signIn(page, mine.arjun);
  const arjun = mine.arjun.membershipId;
  expect(await reply(edit, [arjun, mine.acme, "Mine", [arjun]])).toContain(
    '"status":"denied"',
  );
  expect(await reply(create, [arjun, "Mine", [arjun]])).toContain(
    '"status":"denied"',
  );
  // Nor add to a client they are not assigned to.
  expect(await reply(add, [arjun, mine.northstar, "Mine"])).toContain(
    '"status":"denied"',
  );

  // Deactivated with a live session, and signed out altogether.
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    arjun,
  ]);
  expect(await reply(add, [arjun, mine.acme, "Gone"])).not.toContain(
    '"status":"ok"',
  );
  await page.context().clearCookies();
  expect(await reply(add, [arjun, mine.acme, "Nobody"])).not.toContain(
    '"status":"ok"',
  );

  expect(await stored(mine.admin.workspaceId)).toEqual(before);
});

test("guessed and odd addresses reveal nothing", async ({ page }) => {
  const { arjun, acme, northstar, admin } = await studio();
  const camp = await addProject(admin, northstar, "Annual health camp");
  await signIn(page, arjun);

  for (const path of [
    "/clients/%00",
    "/projects/%00",
    "/clients/..%2Fpeople",
    `/clients/${"a".repeat(2000)}`,
    "/projects/%27%20OR%201%3D1--",
    `/clients/${camp}`,
    `/projects/${acme}`,
    `/projects/${camp}`,
  ]) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBeLessThan(500);
    expect(await response.text(), path).not.toMatch(/Annual health|Northstar/);
    await page.goto(path);
    await expect(heading(page, "Page not found"), path).toBeVisible();
  }
});

test("a demoted Manager keeps no way in through an old assignment", async ({
  page,
}) => {
  const { admin, arjun, acme } = await studio();
  const launch = await addProject(admin, acme, "Launch");
  await openAs(page, arjun, `/clients/${acme}`);
  await expect(page.getByRole("link", { name: "Launch" })).toBeVisible();

  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [
    arjun.membershipId,
  ]);
  // Following a link on the page that was already open.
  await page.getByRole("link", { name: "Launch" }).click();
  await expect(heading(page, "Page not found")).toBeVisible();
  for (const path of [`/clients/${acme}`, `/projects/${launch}`]) {
    await page.goto(path);
    await expect(heading(page, "Page not found")).toBeVisible();
  }
  await page.goto("/projects");
  await expect(page.getByText("No projects to show")).toBeVisible();
});

test("long project and client names do not widen any page", async ({
  page,
}) => {
  const { admin, acme } = await studio();
  const long = "W".repeat(100);
  await query("UPDATE client_companies SET name = $2 WHERE id = $1", [
    acme,
    "M".repeat(100),
  ]);
  const id = await addProject(admin, acme, long);
  const member = await addMember(admin, long, "MANAGER");
  await query(
    `INSERT INTO client_managers (id, workspace_id, client_id, membership_id)
     VALUES (gen_random_uuid(), $1, $2, $3)`,
    [admin.workspaceId, acme, member.membershipId],
  );

  for (const path of [`/clients/${acme}`, `/projects/${id}`, "/projects"]) {
    await openAs(page, admin, path);
    await expectNoSidewaysScroll(page);
  }
  await openAs(page, admin, `/clients/${acme}`);
  await button(page, "Add project").click();
  await expectNoSidewaysScroll(page);
  await page.getByLabel("Project name").fill("Q".repeat(100));
  await dialog(page)
    .getByRole("button", { name: "Add project", exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  await button(page, "Edit client").click();
  await expectNoSidewaysScroll(page);
  // The removal warning, inside the dialog.
  await dialog(page).getByRole("checkbox", { name: /^WWW/ }).uncheck();
  expect(
    await dialog(page).evaluate((box) => box.scrollWidth - box.clientWidth),
  ).toBeLessThanOrEqual(0);
});
