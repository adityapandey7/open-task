// Seeding recurrence rules for S66's screens, straight into the database, and
// driving the day's job (as e2e/recurrence.spec.ts does).
import { randomUUID } from "node:crypto";
import { expect, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import type { Member } from "./client-work-db";

export interface SeedRule {
  title: string;
  clientId: string;
  owner: Member;
  createdBy: Member;
  freq?: "DAILY" | "WEEKLY" | "MONTHLY";
  interval?: number;
  /** 1 = Monday ... 7 = Sunday */
  weekdays?: number[];
  dayOfMonth?: number;
  start?: string;
  /** YYYY-MM-DD; null for none (a stopped rule). */
  next?: string | null;
  end?: string | null;
  dueOffset?: number;
  checklist?: string[];
  /** Stopped by this person, now. */
  stoppedBy?: Member;
  /** An earlier creation time, to order rules. */
  createdAt?: string;
}

export async function addRule(rule: SeedRule): Promise<string> {
  const id = randomUUID();
  const start = rule.start ?? "2026-12-14";
  await query(
    `INSERT INTO recurrence_rules
       (id, workspace_id, title, client_id, owner_id, created_by_id, freq, interval, weekdays,
        day_of_month, start_date, end_date, next_occurrence, due_offset_days, checklist,
        stopped_at, stopped_by_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::"RecurrenceFreq", $8, $9::int[], $10, $11, $12, $13, $14, $15::text[],
             $16, $17, COALESCE($18::timestamptz, now()), now())`,
    [
      id,
      rule.owner.workspaceId,
      rule.title,
      rule.clientId,
      rule.owner.membershipId,
      rule.createdBy.membershipId,
      rule.freq ?? "WEEKLY",
      rule.interval ?? 1,
      rule.weekdays ?? [1],
      rule.dayOfMonth ?? null,
      start,
      rule.end ?? null,
      rule.stoppedBy ? null : rule.next === undefined ? "2026-12-21" : rule.next,
      rule.dueOffset ?? 3,
      rule.checklist ?? [],
      rule.stoppedBy ? new Date().toISOString() : null,
      rule.stoppedBy?.membershipId ?? null,
      rule.createdAt ?? null,
    ],
  );
  return id;
}

/** Marks a seeded task as made by a rule, for a day. */
export async function madeByRule(
  workspaceId: string,
  key: string,
  ruleId: string,
  day: string,
) {
  await query(
    `UPDATE tasks SET recurrence_rule_id = $1, occurrence_date = $2
      WHERE workspace_id = $3 AND number = $4`,
    [ruleId, day, workspaceId, Number(key.slice(2))],
  );
}

/** A history line of a rule's page. */
export async function addRun(
  workspaceId: string,
  ruleId: string,
  run: {
    day: string;
    kind: "CREATED" | "CAUGHT_UP" | "SKIPPED";
    retry?: boolean;
    key?: string;
    owner?: string;
    skippedCount?: number;
    skippedDates?: string[];
  },
) {
  await query(
    `INSERT INTO recurrence_runs
       (id, workspace_id, rule_id, run_day, kind, retry, occurrence_date, task_id, owner_name,
        skipped_count, skipped_dates)
     VALUES ($1, $2, $3, $4, $5::"RecurrenceRunKind", $6, $7,
       (SELECT id FROM tasks WHERE workspace_id = $2 AND number = $8), $9, $10, $11::date[])`,
    [
      randomUUID(),
      workspaceId,
      ruleId,
      run.day,
      run.kind,
      run.retry ?? false,
      run.kind === "SKIPPED" ? null : run.day,
      run.key ? Number(run.key.slice(2)) : null,
      run.owner ?? null,
      run.skippedCount ?? 0,
      run.skippedDates ?? [],
    ],
  );
}

const route = "/api/jobs/run";
const call = (page: Page, now: string, prefix: string): Promise<APIResponse> =>
  page.request.post(route, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": now,
      "x-test-job-prefix": prefix,
    },
  });

/** What the every-minute scheduler does from 08:00 India time on `now`'s day. */
export async function morning(page: Page, workspaceId: string, now: string) {
  expect((await call(page, now, `notify.tick:${workspaceId}:`)).status()).toBe(200);
  const response = await call(page, now, `recurrence.generate:${workspaceId}:`);
  expect(response.status()).toBe(200);
  return response.json();
}
