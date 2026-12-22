// One page of the client portal's Activity log, as one statement (S117).
//
// The one raw read of the data layer. The tenant guard refuses raw SQL, because
// it cannot see which workspace a statement names; this one is given the
// unguarded client by `forWorkspace`, names the workspace in every table it
// opens, and stays in this file. Prisma cannot say it: an activity entry has no
// relation to its task, and whether a status change may be told depends on the
// entries before it.
//
// What a client may be told is decided here, in the query. Nothing else of a
// task's history leaves the database: no other field, no comment text, no
// Internal record and no email address.
import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import {
  ACTIVITY_RANK,
  type ActivityCursor,
  type ActivityKind,
} from "../../lib/portal-activity";

/** How a status of the workspace reads to a client. */
export interface StatusWording {
  name: string;
  said: string;
  /** While a request sent together with the change waits for the client. */
  awaiting: string;
}

export interface PortalFeedPage {
  /** Only what is older than this position; null for the newest. */
  before: ActivityCursor | null;
  /** The most events to read. */
  take: number;
  /** Every status of the workspace, whose names are unique ignoring case. */
  wording: StatusWording[];
}

/** One event of the log, newest first by time, then ACTIVITY_RANK, then id. */
export interface PortalFeedRow {
  kind: ActivityKind;
  id: string;
  at: Date;
  /** The task's. */
  number: number;
  title: string;
  /** Who shared, decided or commented; null for other events and if unknown. */
  personId: string | null;
  personName: string | null;
  /** Of a "version", "approved" or "changes" event. */
  version: number | null;
  /** Of a "status" event, in the client's words. */
  status: string | null;
}

/** How far apart, in milliseconds, a request and its status entry may be. */
const SENT_TOGETHER = 2_000;

function portalFeedSql(
  workspaceId: string,
  clientId: string,
  { before, take, wording }: PortalFeedPage,
): Prisma.Sql {
  // The place in the log goes into every source, so that each stops at `take`.
  // Ids are compared byte by byte, as the cursor's reader expects, whatever the
  // database's collation. From milliseconds, as a date would lose its zone.
  const older = (at: Prisma.Sql, rank: number, id: Prisma.Sql) =>
    before
      ? Prisma.sql`AND (${at}, ${rank}::int, ${id} COLLATE "C") < (
          'epoch'::timestamptz + ${before.ms}::float8 * interval '1 millisecond',
          ${before.rank}::int, ${before.id}::text COLLATE "C")`
      : Prisma.empty;
  const rank = ACTIVITY_RANK;

  return Prisma.sql`
    WITH shared AS MATERIALIZED (
      SELECT id, number, title, created_at FROM tasks
       WHERE workspace_id = ${workspaceId} AND client_id = ${clientId}
         AND visibility = 'SHARED'
    ),
    words AS (
      SELECT lower(name) AS key, said, awaiting
        FROM unnest(
          ${wording.map((status) => status.name)}::text[],
          ${wording.map((status) => status.said)}::text[],
          ${wording.map((status) => status.awaiting)}::text[]
        ) AS w(name, said, awaiting)
    ),
    -- Each time a task really became Shared or Internal, and when that ended.
    -- Tasks start Internal; an entry that repeats what already held is no change.
    switches AS MATERIALIZED (
      SELECT id, task_id, actor_id, value, since,
             lead(since) OVER (PARTITION BY task_id ORDER BY since, sequence) AS until
        FROM (
          SELECT v.id, v.entity_id AS task_id, v.actor_id, v.new_value AS value,
                 v.created_at AS since, v.sequence,
                 lag(v.new_value, 1, 'INTERNAL') OVER (
                   PARTITION BY v.entity_id ORDER BY v.created_at, v.sequence
                 ) AS previous
            FROM shared t
            JOIN activity_entries v
              ON v.workspace_id = ${workspaceId} AND v.entity_type = 'task'
             AND v.entity_id = t.id AND v.field = 'visibility'
             AND v.new_value IN ('SHARED', 'INTERNAL')
        ) entries
       WHERE value <> previous
    ),
    -- When each task was Shared: no status change outside these is told, so the
    -- log starts at the first sharing. A Shared task whose log does not say so
    -- counts as Shared since it was last made Internal, or since it was created.
    periods AS (
      SELECT task_id, since, until FROM switches
       WHERE value = 'SHARED' OR until IS NULL
      UNION ALL
      SELECT id, created_at, NULL FROM shared t
       WHERE NOT EXISTS (SELECT 1 FROM switches s WHERE s.task_id = t.id)
    ),
    -- The kinds of event a client is told about, and no others.
    feed AS (
      (SELECT 'shared' AS kind, s.id, s.since AS at, ${rank.shared}::int AS rank,
              s.task_id, s.actor_id AS person_id, NULL::int AS version, NULL::text AS status
         FROM switches s
        WHERE s.value = 'SHARED'
          ${older(Prisma.sql`s.since`, rank.shared, Prisma.sql`s.id`)}
        ORDER BY s.since DESC, s.id COLLATE "C" DESC
        LIMIT ${take})
      UNION ALL
      -- In the client's words, and only when it then reads differently (internal
      -- review does not). No old value means the task was just created.
      (SELECT 'status', e.id, e.created_at, ${rank.status}::int, e.entity_id, NULL, NULL, reads.said
         FROM periods p
         JOIN activity_entries e
           ON e.workspace_id = ${workspaceId} AND e.entity_type = 'task'
          AND e.entity_id = p.task_id AND e.field = 'status'
          AND e.created_at >= p.since AND (p.until IS NULL OR e.created_at < p.until)
         LEFT JOIN words was ON was.key = lower(e.old_value)
         LEFT JOIN words becomes ON becomes.key = lower(e.new_value)
        CROSS JOIN LATERAL (
          -- Sending writes the request and this entry in one transaction, each
          -- stamped by the app a few milliseconds apart.
          SELECT CASE WHEN becomes.awaiting <> becomes.said AND EXISTS (
                   SELECT 1 FROM approvals a
                     JOIN deliverables d ON d.workspace_id = a.workspace_id AND d.id = a.deliverable_id
                    WHERE a.workspace_id = ${workspaceId} AND a.task_id = e.entity_id
                      AND d.shared_at IS NOT NULL
                      AND a.requested_at BETWEEN
                            e.created_at - ${SENT_TOGETHER}::int * interval '1 millisecond'
                        AND e.created_at + ${SENT_TOGETHER}::int * interval '1 millisecond'
                 ) THEN becomes.awaiting
                 ELSE coalesce(becomes.said, e.new_value) END AS said
        ) reads
        WHERE e.old_value IS NOT NULL AND e.new_value IS NOT NULL
          AND reads.said <> coalesce(was.said, e.old_value)
          ${older(Prisma.sql`e.created_at`, rank.status, Prisma.sql`e.id`)}
        ORDER BY e.created_at DESC, e.id COLLATE "C" DESC
        LIMIT ${take})
      UNION ALL
      -- Versions, decisions and comments are records made for the client in the
      -- first place, so the periods do not cut them: the app's clock and the
      -- database's may differ by a moment, which must not drop a version shared
      -- with the task.
      (SELECT 'version', d.id, d.shared_at, ${rank.version}::int, d.task_id, NULL, d.version, NULL
         FROM shared t
         JOIN deliverables d ON d.workspace_id = ${workspaceId} AND d.task_id = t.id
        WHERE d.shared_at IS NOT NULL
          ${older(Prisma.sql`d.shared_at`, rank.version, Prisma.sql`d.id`)}
        ORDER BY d.shared_at DESC, d.id COLLATE "C" DESC
        LIMIT ${take})
      UNION ALL
      -- Both kinds of decision have one rank, so they are one source.
      (SELECT CASE a.status WHEN 'APPROVED' THEN 'approved' ELSE 'changes' END,
              a.id, a.decided_at, ${rank.approved}::int, a.task_id, a.decided_by_id, d.version, NULL
         FROM shared t
         JOIN approvals a ON a.workspace_id = ${workspaceId} AND a.task_id = t.id
         JOIN deliverables d ON d.workspace_id = a.workspace_id AND d.id = a.deliverable_id
        WHERE a.status IN ('APPROVED', 'CHANGES_REQUESTED') AND a.decided_at IS NOT NULL
          AND d.shared_at IS NOT NULL
          ${older(Prisma.sql`a.decided_at`, rank.approved, Prisma.sql`a.id`)}
        ORDER BY a.decided_at DESC, a.id COLLATE "C" DESC
        LIMIT ${take})
      UNION ALL
      (SELECT 'comment', c.id, c.created_at, ${rank.comment}::int, c.task_id, c.author_id, NULL, NULL
         FROM shared t
         JOIN comments c ON c.workspace_id = ${workspaceId} AND c.task_id = t.id
        WHERE c.visibility = 'SHARED'
          ${older(Prisma.sql`c.created_at`, rank.comment, Prisma.sql`c.id`)}
        ORDER BY c.created_at DESC, c.id COLLATE "C" DESC
        LIMIT ${take})
    ),
    page AS (
      SELECT * FROM feed ORDER BY at DESC, rank DESC, id COLLATE "C" DESC LIMIT ${take}
    )
    SELECT p.kind, p.id, p.at, t.number, t.title,
           m.id AS "personId", u.name AS "personName", p.version, p.status
      FROM page p
      JOIN shared t ON t.id = p.task_id
      LEFT JOIN memberships m ON m.workspace_id = ${workspaceId} AND m.id = p.person_id
      LEFT JOIN users u ON u.id = m.user_id
     ORDER BY p.at DESC, p.rank DESC, p.id COLLATE "C" DESC`;
}

/** At most `take` events of the log of one client company, newest first. */
export const readPortalFeed = (
  client: Pick<PrismaClient, "$queryRaw">,
  workspaceId: string,
  clientId: string,
  page: PortalFeedPage,
): Promise<PortalFeedRow[]> =>
  client.$queryRaw<PortalFeedRow[]>(portalFeedSql(workspaceId, clientId, page));
