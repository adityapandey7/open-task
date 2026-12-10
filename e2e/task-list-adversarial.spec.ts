// S16 and S17: hand-made addresses and list calls.
import { expect, test, type Page } from "@playwright/test";
import {
  addMember,
  addTasks,
  newAdmin,
  openAs,
  type Member,
} from "./client-work-db";
import { button, captureCall, heading, holdServerCalls } from "./helpers";

const titles = (page: Page) =>
  page.locator("main table.tasks tbody td.title").filter({ visible: true });
const summary = (page: Page) =>
  page.locator("main nav.pager").filter({ visible: true }).getByRole("status");

/** 30 tasks of the Admin's, 2 of a Member's. */
async function crowded(): Promise<{ admin: Member; neha: Member }> {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await addTasks(admin, [
    ...Array.from({ length: 30 }, (_, i) => ({
      title: `Admin task ${i + 1}`,
      owner: admin,
    })),
    { title: "Neha task 1", owner: neha },
    { title: "Neha task 2", owner: neha },
  ]);
  return { admin, neha };
}

test("odd page and order values never widen a Member's list", async ({
  page,
}) => {
  const { neha } = await crowded();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openAs(page, neha, "/tasks");
  for (const search of [
    "page=2",
    "page=-1",
    "page=0",
    "page=1.5",
    "page=1e9",
    "page=99999999999999999999",
    "page=2&page=3",
    "order=__proto__&page=constructor",
    `ownerId=x&clientIds=y&take=1000`,
  ]) {
    await page.goto(`/tasks?${search}`);
    await expect(titles(page), search).toHaveText([
      "Neha task 1",
      "Neha task 2",
    ]);
    await expect(summary(page), search).toHaveText(
      "1 to 2 of 2 tasks. Page 1 of 1.",
    );
  }
  expect(errors).toEqual([]);
});

test("a hand-sent list call cannot choose whose tasks it reads", async ({
  page,
}) => {
  const { admin, neha } = await crowded();
  await openAs(page, admin, "/tasks");
  const forge = await captureCall(page, "Next");

  await openAs(page, neha, "/tasks");
  for (const query of [
    { page: 2, order: "soonest", ownerId: admin.membershipId, take: 1000 },
    { page: -5, order: {}, filter: {}, clientIds: null },
    null,
    "page=2",
  ]) {
    const reply = await (
      await forge(page.request, [neha.membershipId, query])
    ).text();
    expect(reply).toContain('"total":2');
    expect(reply).not.toContain("Admin task");
  }
  // Claiming to be the Admin's screen gets nothing.
  const reply = await (
    await forge(page.request, [admin.membershipId, { page: 1 }])
  ).text();
  expect(reply).toContain('"status":"stale"');
  expect(reply).not.toContain("Admin task");
});

test("an address that names no task is not found", async ({ page }) => {
  const { admin } = await crowded();
  await openAs(page, admin, "/tasks");
  for (const key of ["T-0", "T-01", "t-1", "1", "T-2147483648", "T-1%00"]) {
    for (const path of [`/tasks/${key}`, `/tasks/${key}/edit`]) {
      await page.goto(path);
      await expect(heading(page, "Page not found"), path).toBeVisible();
    }
  }
});

test("Back while a page is on its way ends where the address says", async ({
  page,
}) => {
  const { admin } = await crowded();
  await openAs(page, admin, "/tasks");
  await button(page, "Next").click();
  await expect(summary(page)).toHaveText("26 to 32 of 32 tasks. Page 2 of 2.");
  await expect(page).toHaveURL("/tasks?page=2");

  // Ask for page 1, then go Back (to page 1's entry) before it answers.
  const release = await holdServerCalls(page);
  await button(page, "Previous").click();
  await expect(summary(page)).toHaveText("Loading page 1...");
  await page.goBack();
  release();
  await expect(summary(page)).toHaveText("1 to 25 of 32 tasks. Page 1 of 2.");
  await expect(page).toHaveURL("/tasks");
});
