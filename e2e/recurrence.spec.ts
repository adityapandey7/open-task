// E08 S65: the scheduler path of recurring tasks on the production build. The
// engine has no screens, so the rule is a row seeded through the e2e database
// helper, and the day's work is driven through POST /api/jobs/run with
// x-test-now (08:30 India time) and x-test-job-prefix, so that parallel tests and
// --repeat-each never run each other's jobs: the notification tick schedules
// `recurrence.generate`, the runner makes the task. The one visible result is the
// task in the Tasks list.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import { addMember, openAs, studio } from "./client-work-db";

const route = "/api/jobs/run";
const FRI = "2026-12-18T03:00:00Z";
const SAT = "2026-12-19T03:00:00Z";

const run = (page: Page, now: string, prefix: string): Promise<APIResponse> =>
  page.request.post(route, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": now,
      "x-test-job-prefix": prefix,
    },
  });

/** What the every-minute scheduler does from 08:00: the tick, then the day's jobs. */
async function morning(page: Page, workspaceId: string, now: string) {
  expect((await run(page, now, `notify.tick:${workspaceId}:`)).status()).toBe(200);
  const response = await run(page, now, `recurrence.generate:${workspaceId}:`);
  expect(response.status()).toBe(200);
  return response.json();
}

test("a daily rule makes one task a day, with owner and an unticked checklist, however often the job runs", async ({
  page,
}) => {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const workspaceId = all.admin.workspaceId;
  const title = `Weekly review ${randomBytes(8).toString("hex")}`;
  const ruleId = randomUUID();
  await query(
    `INSERT INTO recurrence_rules
       (id, workspace_id, title, client_id, owner_id, created_by_id, freq, interval, weekdays,
        start_date, next_occurrence, due_offset_days, checklist, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'DAILY', 1, '{}', '2026-12-18', '2026-12-18', 2,
             ARRAY['Pull last week''s metrics', 'Send the calendar'], now())`,
    [ruleId, workspaceId, title, all.acme, neha.membershipId, all.admin.membershipId],
  );
  const made = () =>
    query<{ owner_id: string; due: string; occurrence: string; open_items: string }>(
      `SELECT t.owner_id, t.due_date::text AS due, t.occurrence_date::text AS occurrence,
              (SELECT count(*) FROM checklist_items c
                WHERE c.workspace_id = t.workspace_id AND c.task_id = t.id AND NOT c.done)::text AS open_items
       FROM tasks t WHERE t.workspace_id = $1 AND t.recurrence_rule_id = $2
       ORDER BY t.occurrence_date`,
      [workspaceId, ruleId],
    );

  // 06:00 India time: nothing is due yet.
  await morning(page, workspaceId, "2026-12-18T00:30:00Z");
  expect(await made()).toEqual([]);

  expect(await morning(page, workspaceId, FRI)).toMatchObject({ failed: 0, done: 1 });
  // The same morning again: the job is already done, and no second task appears.
  await morning(page, workspaceId, FRI);
  expect(await made()).toEqual([
    { owner_id: neha.membershipId, due: "2026-12-20", occurrence: "2026-12-18", open_items: "2" },
  ]);

  // The next morning makes the next day's task.
  expect(await morning(page, workspaceId, SAT)).toMatchObject({ failed: 0, done: 1 });
  expect((await made()).map((row) => row.occurrence)).toEqual(["2026-12-18", "2026-12-19"]);

  await openAs(page, all.admin, "/tasks");
  await expect(page.getByRole("link", { name: title }).first()).toBeVisible();
});
