---
id: S117
epic: E04
title: Push portal activity paging into the database query instead of building the whole feed
status: done
ui: false
size: S
depends_on: [S39, S116]
mockup: ""
---

## User story
As a client with a long history of shared work, I want the Activity page and "Load more" to stay fast, so that the log is as quick in its third year as in its first week.

## Acceptance criteria
- **Given** a client company with any amount of history **When** one page of its Activity log is read **Then** the app reads at most the page and one row more (51 rows) in one statement, plus the workspace's statuses; the whitelist and the place in the log are applied in the query to every source.
- **Given** the same data **When** a client reads the log **Then** every event, its wording, the order (also of events at the same moment), "Load more" and the cursor are exactly as before, also when events are added or removed between two pages; what a client must not see is left out by the query itself.
- **Given** a seeded mixed history with many ties **When** it is paged through at several page sizes **Then** the pages equal those cut from the full feed as S39 built it, and a test shows that the rows read and the queries made do not grow with the history.

## Notes
- The log has no filters a client can choose (no project, no type), so there were none to move. The page size is still 50.
- `activity.portalFeed(clientId, page)` is now one raw statement in `src/server/data/portal-feed.ts`: each of the five sources (sharings, status changes, versions, decisions, comments) is ordered newest first, cut at the cursor and limited to 51, and the five are merged and limited to 51 again. Prisma's query language cannot say it: an activity entry has no relation to its task, and whether a status change may be told depends on the entries before it.
- It is the only raw read of the data layer. The tenant guard is unchanged and still refuses raw access; `forWorkspace` hands this one function the unguarded client and the workspace id, which the statement names in every tenant table it opens. It is therefore not offered inside a transaction.
- The wording stays in one place, `clientStatus` in `serialise.ts`: the query is given each status's words as parameters.
- Cursors handed out before this change stay valid (same format, same order).
- Approvals' `settledAt` (S116) is not read: the log still shows decisions by `decidedAt`, and nothing for a withdrawn or replaced request.
- Status names are matched ignoring case by the database's `lower()` instead of JavaScript's. `task_statuses.name` is `citext`, which uses the same rule, so a status always finds its own words; the two could differ only for a rename that changed nothing but the case of a letter outside ASCII.
- No index was added. Measured on a test's own database (6,040 tasks, 126,840 activity entries, 60,400 comments, 18,120 versions, 18,120 approvals, one workspace), median of 3 to 5 runs while other work was running on the machine:

| Company | Events | Rows read before | Rows read now | First page before | First page now | A page from the middle |
|---|---|---|---|---|---|---|
| 30 shared tasks | 450 | 660 | 51 | 65 ms | 31 ms | 30 ms |
| 1,500 shared tasks | 22,500 | 33,000 | 51 | 2,859 ms | 166 ms | 140 ms |

- What is bounded is what the database returns to the app. Inside the database the statement still looks through the company's own shared history to find the newest 51 of each source (existing indexes for the small company; sequential scans, chosen by the planner, for the large one, which owns a third of the workspace), so its time still grows with the history, at a much lower rate. EXPLAIN ANALYZE of the large case: 175 ms, of which status changes 80, sharings 30, comments 27, decisions 22, versions 12. An index on (workspace, time) could only help comments, decisions and versions, about 60 ms of this extreme case; that was not tried, and did not justify three more indexes on tables written all day. Revisit if one company nears 50,000 events (about 0.4 s a page if the time grows in proportion).

## Test plan
- Unit: `tests/unit/portal-activity.test.ts` (the rules on the full feed, unchanged cases; the page made from rows), `tests/unit/activity.test.ts` (method list).
- Integration: `tests/integration/portal-activity-paging.test.ts` (equivalence at 1, 3, 7, 50 and 1,000 a page, any cursor, changes between pages; rows and queries read); unchanged: `portal-activity`, `portal-scope`, `access-control`, `isolation`, `tasks`.
- E2E (Playwright): no change expected; `portal-activity` covers the page and "Load more".
