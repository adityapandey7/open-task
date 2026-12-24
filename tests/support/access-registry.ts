// E11 S90: the access-control registry. Every route handler, page, server action
// and job handler in src/ is listed here with the class of caller it serves.
//
//   tests/unit/access-registry.test.ts        scans src/ and fails when something
//                                             exists that is not listed here, or
//                                             a listed thing no longer exists.
//   tests/integration/access-control.test.ts  calls every listed entry as every
//                                             kind of caller and checks it refuses.
//
// HOW TO REGISTER A NEW ENDPOINT (the steps a story adds an endpoint with)
//   1. Route handler (src/app/**/route.ts): add an entry to ROUTES under its path
//      relative to src/app, with one entry per exported method (GET, POST, ...).
//      HEAD handlers that only answer 405 are listed as `"inert"`.
//   2. Server action file (a file with "use server"): add an entry to ACTIONS under
//      its path relative to src/app, with one entry per exported function.
//   3. Page (src/app/**/page.tsx): add an entry to PAGES. A page behind AreaPage
//      names its `area` and the `roles` that may open it (the suite runs the page
//      for every role and compares); one behind PortalPage is `portal`.
//   4. Job handler (a key of jobHandlers() in src/server/jobs/handlers.ts, or any
//      exported `...Handler`): add it to JOBS with the test file that covers its
//      workspace scope.
//   5. Choose the class:
//        "staff"       any signed-in team member; records only as the role table
//                      allows (an unrelated Member, Guest or Manager sees nothing
//                      of another person's task).
//        "role-gated"  also name `gate`, the policy action (src/server/policy/
//                      permissions.ts) the entry needs. A caller whose role has no
//                      scope for it may never be listed in `allow`.
//        "portal"      client users only, for their own company's Shared records.
//        "any"         every signed-in person, for their own data only (profile).
//        "public"      no session. Needs its own `checks` (bad secret, bad token,
//                      expired or used link, malformed body: a documented status,
//                      never data).
//   6. `calls` builds the argument lists. Pass the caller's own membership as the
//      screen (`a.s`) so that a refusal comes from policy, not from "stale". The
//      suite aims every call at the target records seeded in the integration test
//      (`a.t`, with `a.i` the internal or shared task): the Admin's own Internal
//      task of client X. `allow` lists callers that may legitimately succeed (they
//      must still see none of the target's data). Everyone else must be refused:
//      unauthenticated, wrong role, wrong workspace, client Y against client X.
//   7. Run `npx vitest run tests/unit/access-registry.test.ts
//      tests/integration/access-control.test.ts`. A refusal that is not refused
//      is a defect: fix the code, do not widen `allow` to make the test pass.
//
// No imports from src/ here beyond types, so that the unit test needs no database.
import { createHmac, randomBytes } from "node:crypto";
import type { Action } from "../../src/server/policy/permissions";

/** Who calls. "admin" is the Admin of the target workspace; "adminB" is another workspace's. */
export type Caller =
  | "none"
  | "admin"
  | "adminB"
  | "manager"
  | "member"
  | "guest"
  | "clientX"
  | "clientY";

export const CALLERS: readonly Caller[] = [
  "none",
  "admin",
  "adminB",
  "manager",
  "member",
  "guest",
  "clientX",
  "clientY",
];

/** The app's own origin, as the routes read it from AUTH_URL (tests/support/app-env.ts sets a default). */
export const APP_ORIGIN = new URL(process.env.AUTH_URL ?? "http://app.example.test").origin;

/** The ids of one task of client X, with what hangs off it. */
export interface Ids {
  key: string;
  commentId: string;
  deliverableId: string;
  approvalId: string;
}

/** The seeded records every call is aimed at (workspace A, client X; client Y beside it). */
export interface Target {
  /** The Admin's Internal task of client X, and a Shared one. */
  internal: Ids;
  shared: Ids;
  clientId: string;
  otherClientId: string;
  projectId: string;
  /** A pending staff invitation and a pending client invitation of client X. */
  staffInvitationId: string;
  clientInvitationId: string;
  /** A client user of X, and an unrelated Member. */
  clientMembershipId: string;
  memberMembershipId: string;
  /** The Admin's private saved view, and a view shared with the team. */
  viewId: string;
  sharedViewId: string;
  ruleId: string;
  fieldId: string;
  batchId: string;
  addressId: string;
  senderId: string;
  notificationId: string;
  noticeId: string;
  messageId: string;
  statusId: string;
  otherStatusId: string;
  templateId: string;
  checklistItemId: string;
  tagId: string;
  /** A READY workspace export, a READY access copy and a FAILED erasure of the Member (E11 S91, S93). */
  exportId: string;
  accessRequestId: string;
  erasureRequestId: string;
}

/** What a call is built from. */
export interface Arg {
  /** The caller's own membership id: the "screen" the page was rendered for. */
  s: string;
  t: Target;
  i: Ids;
  /** A caller-independent request id, fresh per call. */
  uid: string;
  /** The status list's revision in the caller's own workspace (a stale one would read "changed"). */
  rev: string;
  caller: Caller;
}

interface Common {
  /** The policy action that gates it; the suite checks `allow` against the role table. */
  gate?: Action;
  /** Callers other than the legitimate one that may succeed. They must see none of the target's data. */
  allow?: readonly Caller[];
  /**
   * Statuses, besides the usual refusals (denied, stale, gone, ...), that this
   * entry answers a refused caller with. Say why next to each use. The suite also
   * proves that nothing changed.
   */
  refusedAs?: readonly string[];
}

export interface ActionEntry extends Common {
  class: "staff" | "role-gated" | "portal" | "any";
  /** One list of arguments per call. */
  calls: (a: Arg) => unknown[][];
  /**
   * For an entry with `allow`: calls aimed at something the allowed caller may
   * NOT touch (another company's id), which they must be refused all the same.
   */
  foreign?: (a: Arg) => unknown[][];
  /** "get": answers `signed-out` instead of redirecting when nobody is signed in. */
  auth?: "require" | "get";
}

export interface RouteCall extends Common {
  class: "staff" | "role-gated" | "portal";
  request: (a: Arg) => { request: Request; params?: Record<string, string> };
}

/** Public endpoints and routes: explicit checks, run against the real handler. */
export interface PublicCheck {
  name: string;
  run: (env: PublicEnv) => Promise<void>;
}

export interface PublicEnv {
  /** Calls the module `file` (relative to src/app) and returns what it answers. */
  route: (
    file: string,
    method: string,
    request: Request,
    params?: Record<string, string>,
  ) => Promise<Response>;
  action: (file: string, name: string, ...args: unknown[]) => Promise<unknown>;
  /** Runs `body` with these environment variables (undefined removes one). */
  withEnv: <T>(vars: Record<string, string | undefined>, body: () => Promise<T>) => Promise<T>;
  secrets: { cron: string; inbound: string };
  /** A new email that the provider accepted, and where an email stands. */
  sentEmail: () => Promise<{ id: string }>;
  emailStatus: (id: string) => Promise<"PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED">;
  /** Approval links of the seeded requests, by state; and the ids they decide. */
  links: {
    valid: string;
    validApprovalId: string;
    /** A valid link for a request about a file, and the other company's request id. */
    validFile: string;
    otherApprovalId: string;
    expired: string;
    revoked: string;
    /** A request already decided by the colleague. */
    used: string;
    usedApprovalId: string;
  };
  markers: { all: string; internal: string };
  /** Counts of rows the endpoint must not change, taken now. */
  snapshot: () => Promise<Record<string, number>>;
  /** Cookies that were set by the last public action. */
  cookiesSet: () => string[];
  /** A sign-in, sign-up or invitation token that does not work. */
  deadTokens: string[];
}

export interface PublicRoute {
  class: "public";
  checks: readonly PublicCheck[];
}

export type RouteMethod = RouteCall | PublicRoute | "inert";

export interface RouteEntry {
  [method: string]: RouteMethod;
}

export interface PublicAction {
  class: "public";
  checks: readonly PublicCheck[];
}

export type ActionRegistryEntry = ActionEntry | PublicAction;

export type PageEntry =
  | { class: "public"; note: string }
  /** Behind AreaPage: `roles` may open it, every other role (and nobody) is refused. */
  | { class: "area"; area: string; roles: readonly string[] }
  /** Behind requireViewer only: every team role; a client user goes to the portal. */
  | { class: "viewer" }
  /** Behind PortalPage: a client user only; the team goes to /home. */
  | { class: "portal" };

export interface JobEntry {
  /** The job's name, as queued. */
  name: string;
  /** Who may cause it: nobody but the scheduler (POST /api/jobs/run with CRON_SECRET) and the app itself. */
  class: "internal";
  /** A test file that proves the handler touches only its payload's workspace. */
  coveredBy: string;
}

/** The HTTP statuses that mean "refused" (a redirect to sign in or to the 404 page counts too). */
export const REFUSED_STATUSES = [401, 403, 404, 409];

/** The team roles that may see their own scoped records, and another workspace's Admin. */
const SCOPED: readonly Caller[] = ["manager", "member", "guest", "adminB"];
const OTHER_ADMIN: readonly Caller[] = ["adminB"];
const CLIENTS: readonly Caller[] = ["clientX", "clientY"];

const task = (a: Arg) => a.i.key;
const origin = { origin: APP_ORIGIN } as const;

const PDF_NAME = "banners.pdf";

// ---------------------------------------------------------------------------
// Server actions
// ---------------------------------------------------------------------------
export const ACTIONS: Record<string, Record<string, ActionRegistryEntry>> = {
  "(app)/_components/filter-actions.ts": {
    countTasks: {
      class: "staff",
      gate: "task.view",
      allow: SCOPED,
      calls: (a) => [
        [a.s, `client=${a.t.clientId}`],
        [a.s, `client=${a.t.clientId}`, "MY_WORK"],
      ],
    },
  },
  "(app)/_components/notifications/actions.ts": {
    loadUnread: { class: "staff", allow: SCOPED, calls: (a) => [[a.s]] },
    loadPanel: { class: "staff", allow: SCOPED, calls: (a) => [[a.s]] },
    markRead: { class: "staff", calls: (a) => [[a.s, a.t.notificationId]] },
    markAllRead: { class: "staff", allow: SCOPED, calls: (a) => [[a.s]] },
    open: { class: "staff", calls: (a) => [[a.s, a.t.notificationId]] },
  },
  "(app)/_components/saved-view-actions.ts": {
    loadViews: {
      class: "staff",
      allow: SCOPED,
      calls: (a) => [[a.s, "TASKS"], [a.s, "DASHBOARD"], [a.s, "MY_WORK"]],
    },
    saveViewAction: {
      class: "staff",
      allow: SCOPED,
      calls: (a) => [
        [a.s, "TASKS", `Hostile ${a.uid}`, `client=${a.t.clientId}`],
        [a.s, "TASKS", `Hostile shared ${a.uid}`, "group=client", true],
      ],
    },
    shareViewAction: { class: "staff", calls: (a) => [[a.s, a.t.viewId]] },
    unshareViewAction: { class: "staff", calls: (a) => [[a.s, a.t.sharedViewId]] },
    // A view shared with the team may be copied by any team member of that workspace.
    saveCopyAction: {
      class: "staff",
      allow: ["manager", "member", "guest"],
      calls: (a) => [[a.s, a.t.viewId, `Copy ${a.uid}`], [a.s, a.t.sharedViewId, `Copy ${a.uid}`]],
    },
    renameViewAction: {
      class: "staff",
      calls: (a) => [[a.s, a.t.viewId, `Renamed ${a.uid}`], [a.s, a.t.sharedViewId, `Renamed ${a.uid}`]],
    },
    updateViewAction: {
      class: "staff",
      calls: (a) => [[a.s, a.t.viewId, "group=client"], [a.s, a.t.sharedViewId, "group=client"]],
    },
    deleteViewAction: {
      class: "staff",
      calls: (a) => [[a.s, a.t.viewId], [a.s, a.t.sharedViewId]],
    },
  },
  "(app)/clients/[id]/client-users-actions.ts": {
    inviteClientUser: {
      class: "role-gated",
      gate: "clientUser.invite",
      // The role table lets a client user invite colleagues to their OWN company
      // (the portal's "Your team"), and the function takes the company from the
      // caller, whatever clientId was asked for: client Y naming X's company
      // invites into Y's. tests/integration/access-control.test.ts proves X got none.
      allow: CLIENTS,
      calls: (a) => [[a.s, a.t.clientId, `hostile-${a.uid}@example.test`]],
    },
    resendClientInvitation: {
      class: "role-gated",
      gate: "clientUser.manage",
      calls: (a) => [[a.s, a.t.clientId, a.t.clientInvitationId]],
    },
    cancelClientInvitation: {
      class: "role-gated",
      gate: "clientUser.manage",
      calls: (a) => [[a.s, a.t.clientId, a.t.clientInvitationId]],
    },
    deactivateClientUser: {
      class: "role-gated",
      gate: "clientUser.manage",
      calls: (a) => [[a.s, a.t.clientId, a.t.clientMembershipId]],
    },
    reactivateClientUser: {
      class: "role-gated",
      gate: "clientUser.manage",
      calls: (a) => [[a.s, a.t.clientId, a.t.clientMembershipId]],
    },
  },
  "(app)/clients/actions.ts": {
    createClient: {
      class: "role-gated",
      gate: "client.manage",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, `Hostile client ${a.uid}`, []]],
    },
    updateClient: {
      class: "role-gated",
      gate: "client.manage",
      calls: (a) => [
        [a.s, a.t.clientId, `Hostile ${a.uid}`, []],
        [a.s, a.t.clientId, `Hostile ${a.uid}`, [], { name: "Any", managerIds: [] }],
      ],
    },
    addProject: {
      class: "role-gated",
      gate: "project.manage",
      calls: (a) => [[a.s, a.t.clientId, `Hostile project ${a.uid}`]],
    },
  },
  "(app)/dashboard/actions.ts": {
    applyBulk: {
      class: "role-gated",
      gate: "task.editStatus",
      calls: (a) => [
        [a.s, [{ key: task(a), version: 0 }], { kind: "status", statusId: a.t.statusId }, true],
        [a.s, [{ key: task(a), version: 0 }], { kind: "assignee", ownerId: a.s }, true],
        [a.s, [{ key: task(a), version: 0 }], { kind: "dates", dueDate: "2026-12-30" }, true],
      ],
    },
  },
  "(app)/people/actions.ts": {
    invite: {
      class: "role-gated",
      gate: "users.manage",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, `hostile-${a.uid}@example.test`, "MEMBER"]],
    },
    resend: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.staffInvitationId]],
    },
    cancel: {
      class: "role-gated",
      gate: "users.manage",
      // Cancelling is idempotent: an invitation that is not the caller's reads as
      // "already cancelled". The suite proves the real one was left alone.
      refusedAs: ["cancelled"],
      calls: (a) => [[a.s, a.t.staffInvitationId]],
    },
    setRole: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.memberMembershipId, "ADMIN"]],
    },
    deactivate: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.memberMembershipId]],
    },
    reactivate: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.memberMembershipId]],
    },
    saveDetails: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [
        [a.s, a.t.memberMembershipId, "Hostile", `hostile-${a.uid}@example.test`, ""],
        [a.s, a.t.memberMembershipId, "Hostile", "same@example.test", "same@example.test"],
      ],
    },
    // For a Member these name their own membership: that is for My profile, not here.
    resendAddressLink: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.memberMembershipId]],
    },
    keepAddress: {
      class: "role-gated",
      gate: "users.manage",
      calls: (a) => [[a.s, a.t.memberMembershipId]],
    },
  },
  "(app)/profile/actions.ts": {
    saveNotificationChoices: {
      class: "staff",
      allow: SCOPED,
      // A client user has no notification choices: the refusal reads "failed".
      refusedAs: ["failed"],
      calls: (a) => [[a.s, {}]],
    },
  },
  "(app)/recurring/actions.ts": {
    saveRule: {
      class: "role-gated",
      gate: "recurrence.manage",
      calls: (a) => [
        [
          a.s,
          null,
          {
            title: `Hostile rule ${a.uid}`,
            clientId: a.t.clientId,
            ownerId: a.s,
            freq: "DAILY",
            startDate: "2099-01-01",
          },
        ],
        [a.s, a.t.ruleId, { title: `Hostile edit ${a.uid}` }],
      ],
    },
    stopRuleAction: {
      class: "role-gated",
      gate: "recurrence.manage",
      calls: (a) => [[a.s, a.t.ruleId]],
    },
  },
  "(app)/settings/custom-fields/actions.ts": {
    createField: {
      class: "role-gated",
      gate: "customfield.manage",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, { name: `Hostile ${a.uid}`, type: "TEXT" }]],
    },
    // A field id that is not in the caller's own workspace reads "changed": the
    // list they were shown is not the one that is there.
    updateField: {
      class: "role-gated",
      gate: "customfield.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.t.fieldId, { name: `Hostile ${a.uid}` }]],
    },
    moveField: {
      class: "role-gated",
      gate: "customfield.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.t.fieldId, "up"]],
    },
    archiveField: {
      class: "role-gated",
      gate: "customfield.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.t.fieldId]],
    },
    restoreField: {
      class: "role-gated",
      gate: "customfield.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.t.fieldId]],
    },
  },
  "(app)/settings/email-capture/actions.ts": {
    setAddressActiveAction: {
      class: "role-gated",
      gate: "capture.manage",
      calls: (a) => [
        [a.s, { addressId: a.t.addressId }, false],
        [a.s, { projectId: a.t.projectId }, true],
      ],
    },
    rotateAddressAction: {
      class: "role-gated",
      gate: "capture.manage",
      calls: (a) => [[a.s, a.t.addressId]],
    },
    addSenderAction: {
      class: "role-gated",
      gate: "capture.manage",
      allow: OTHER_ADMIN,
      calls: (a) => [
        [a.s, { kind: "EMAIL", value: `hostile-${a.uid}@example.com`, mapTo: "" }],
        [a.s, { kind: "EMAIL", value: `hostile2-${a.uid}@example.com`, mapTo: `client:${a.t.clientId}` }],
      ],
    },
    removeSenderAction: {
      class: "role-gated",
      gate: "capture.manage",
      calls: (a) => [[a.s, a.t.senderId]],
    },
  },
  "(app)/settings/import/map/actions.ts": {
    previewMapping: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [
        [a.s, a.t.batchId, { mapping: ["title"], dateOrder: null, fixes: [] }, {}],
      ],
    },
    saveMapping: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [
        [a.s, a.t.batchId, { mapping: ["title"], dateOrder: null, fixes: [] }],
      ],
    },
  },
  "(app)/settings/import/run/actions.ts": {
    startRun: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [[a.s, a.t.batchId]],
    },
    resumeRun: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [[a.s, a.t.batchId]],
    },
    pollRun: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [[a.s, a.t.batchId]],
    },
    readRun: {
      class: "role-gated",
      gate: "import.manage",
      auth: "get",
      calls: (a) => [[a.s, a.t.batchId]],
    },
  },
  "(app)/settings/mode/actions.ts": {
    dismissTemplateNotice: {
      class: "role-gated",
      gate: "settings.manage",
      calls: (a) => [[a.s, a.t.noticeId]],
    },
    saveWorkspaceMode: {
      class: "role-gated",
      gate: "settings.manage",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, true]],
    },
  },
  "(app)/settings/statuses/actions.ts": {
    loadPostApproval: {
      class: "role-gated",
      gate: "settings.manage",
      // Another workspace's Admin reads their own setting.
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s]],
    },
    addStatus: {
      class: "role-gated",
      gate: "settings.manage",
      // Another workspace's Admin adds to their own list.
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, a.rev, `Hostile ${a.uid}`, "ACTIVE"]],
    },
    // A status id that is not in the caller's own list reads "changed": the list
    // they were shown is not the one that is there. The suite proves nothing moved.
    renameStatus: {
      class: "role-gated",
      gate: "settings.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.rev, a.t.statusId, `Hostile ${a.uid}`]],
    },
    moveStatus: {
      class: "role-gated",
      gate: "settings.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.rev, a.t.statusId, "up"]],
    },
    savePostApprovalStatus: {
      class: "role-gated",
      gate: "settings.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.rev, a.t.statusId]],
    },
    removeStatus: {
      class: "role-gated",
      gate: "settings.manage",
      refusedAs: ["changed"],
      calls: (a) => [[a.s, a.rev, a.t.statusId, a.t.otherStatusId]],
    },
  },
  "(app)/settings/tags/actions.ts": {
    removeTag: {
      class: "role-gated",
      gate: "settings.manage",
      // A tag that is not in the caller's workspace reads as removed already, as
      // one another Admin removed first does. The suite proves the real one stays.
      refusedAs: ["removed"],
      calls: (a) => [[a.s, a.t.tagId]],
    },
  },
  "(app)/settings/export/actions.ts": {
    // Another workspace's Admin exports, and reads the state of, their own workspace.
    requestExport: {
      class: "role-gated",
      gate: "workspaceExport.manage",
      auth: "get",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s]],
    },
    readExport: {
      class: "role-gated",
      gate: "workspaceExport.manage",
      auth: "get",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s]],
    },
  },
  "(app)/settings/delete-workspace/actions.ts": {
    // It names no workspace: another workspace's Admin reaches their own, whose name
    // was not typed and whose deletion was not planned.
    planDeletionAction: {
      class: "role-gated",
      gate: "workspace.delete",
      auth: "get",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, "Not the name of it"]],
    },
    cancelDeletionAction: {
      class: "role-gated",
      gate: "workspace.delete",
      auth: "get",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s]],
    },
  },
  "(app)/settings/data-requests/actions.ts": {
    previewErasureAction: {
      class: "role-gated",
      gate: "dataRequest.erase",
      auth: "get",
      calls: (a) => [[a.s, `member:${a.t.memberMembershipId}`], [a.s, `invited:${a.t.staffInvitationId}`]],
    },
    startAccessAction: {
      class: "role-gated",
      gate: "dataRequest.access",
      auth: "get",
      calls: (a) => [[a.s, `member:${a.t.memberMembershipId}`], [a.s, `invited:${a.t.staffInvitationId}`]],
    },
    eraseAction: {
      class: "role-gated",
      gate: "dataRequest.erase",
      auth: "get",
      calls: (a) => [
        [a.s, `member:${a.t.memberMembershipId}`, "someone@example.test"],
        [a.s, `invited:${a.t.staffInvitationId}`, "someone@example.test"],
      ],
    },
    retryErasureAction: {
      class: "role-gated",
      gate: "dataRequest.erase",
      auth: "get",
      calls: (a) => [[a.s, a.t.erasureRequestId, "someone@example.test"]],
    },
    retryAccessAction: {
      class: "role-gated",
      gate: "dataRequest.access",
      auth: "get",
      calls: (a) => [[a.s, a.t.accessRequestId], [a.s, a.t.erasureRequestId]],
    },
    readRequestAction: {
      class: "role-gated",
      gate: "dataRequest.access",
      auth: "get",
      calls: (a) => [[a.s, a.t.accessRequestId], [a.s, a.t.erasureRequestId]],
    },
  },
  "(app)/settings/templates/actions.ts": {
    applyPickedTemplate: {
      class: "role-gated",
      gate: "template.apply",
      allow: OTHER_ADMIN,
      calls: (a) => [[a.s, a.t.templateId, `Hostile Co ${a.uid}`]],
    },
  },
  "(app)/tasks/[id]/actions.ts": {
    addWatcher: {
      class: "staff",
      gate: "task.editWatchersTags",
      calls: (a) => [[a.s, task(a), a.s]],
    },
    removeWatcher: {
      class: "staff",
      gate: "task.editWatchersTags",
      calls: (a) => [[a.s, task(a), a.s]],
    },
    addTag: {
      class: "staff",
      gate: "task.editWatchersTags",
      calls: (a) => [[a.s, task(a), `hostile${a.uid.slice(0, 8)}`]],
    },
    removeTag: {
      class: "staff",
      gate: "task.editWatchersTags",
      calls: (a) => [[a.s, task(a), a.t.tagId]],
    },
    loadChecklist: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    addChecklistItem: {
      class: "staff",
      gate: "checklist.edit",
      calls: (a) => [[a.s, task(a), `hostile step ${a.uid}`]],
    },
    tickChecklistItem: {
      class: "staff",
      gate: "checklist.edit",
      calls: (a) => [[a.s, task(a), a.t.checklistItemId, true]],
    },
    editChecklistItem: {
      class: "staff",
      gate: "checklist.edit",
      calls: (a) => [[a.s, task(a), a.t.checklistItemId, `hostile ${a.uid}`]],
    },
    removeChecklistItem: {
      class: "staff",
      gate: "checklist.edit",
      calls: (a) => [[a.s, task(a), a.t.checklistItemId]],
    },
    restoreChecklistItem: {
      class: "staff",
      gate: "checklist.edit",
      calls: (a) => [[a.s, task(a), { text: `hostile ${a.uid}`, done: false, position: 1 }]],
    },
    loadCustomPanel: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    saveCustomValue: {
      class: "staff",
      gate: "customvalue.edit",
      calls: (a) => [[a.s, task(a), a.t.fieldId, "Hostile"]],
    },
    loadSubtasks: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    addSubtask: {
      class: "staff",
      gate: "subtask.edit",
      calls: (a) => [
        [
          a.s,
          task(a),
          {
            title: `hostile subtask ${a.uid}`,
            ownerId: a.s,
            statusId: a.t.statusId,
            dueDate: "",
            visibility: "SHARED",
          },
        ],
      ],
    },
    loadEmailSource: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    loadOriginalMessage: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    loadTriageForm: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    saveTriageClient: {
      class: "staff",
      gate: "task.editDetails",
      calls: (a) => [[a.s, task(a), { clientId: a.t.otherClientId, version: 0, handOver: true }]],
    },
    saveDeliverableLink: {
      class: "staff",
      gate: "task.editDeliverable",
      calls: (a) => [[a.s, task(a), "https://example.com/hostile", a.i.deliverableId]],
    },
    removeDeliverable: {
      class: "staff",
      gate: "task.editDeliverable",
      calls: (a) => [[a.s, task(a), a.i.deliverableId]],
    },
    setTaskStatus: {
      class: "staff",
      gate: "task.editStatus",
      calls: (a) => [[a.s, task(a), a.t.statusId, 0], [a.s, task(a), a.t.statusId, 0, true]],
    },
    sendTaskForReview: {
      class: "staff",
      gate: "task.editStatus",
      calls: (a) => [[a.s, task(a), 0]],
    },
    sendTaskToClient: {
      class: "staff",
      gate: "approval.send",
      calls: (a) => [[a.s, task(a), a.i.deliverableId]],
    },
    loadSentMessages: { class: "staff", gate: "approval.send", calls: (a) => [[a.s, task(a)]] },
    loadReminder: { class: "staff", gate: "approval.send", calls: (a) => [[a.s, task(a)]] },
    retrySentMessage: {
      class: "staff",
      gate: "approval.send",
      calls: (a) => [[a.s, task(a), a.uid]],
    },
    withdrawTaskApproval: {
      class: "staff",
      gate: "approval.send",
      calls: (a) => [[a.s, task(a), a.i.approvalId]],
    },
    decideTaskReview: {
      class: "staff",
      gate: "approval.decide",
      calls: (a) => [[a.s, task(a), 0, "approve", "Hostile"]],
    },
    confirmTaskReport: {
      class: "staff",
      gate: "task.editStatus",
      calls: (a) => [[a.s, task(a), 0, null], [a.s, task(a), 0, "Hostile", true]],
    },
    dismissTaskReport: {
      class: "staff",
      gate: "task.editStatus",
      calls: (a) => [[a.s, task(a), null]],
    },
    loadReportState: { class: "staff", gate: "task.view", calls: (a) => [[a.s, task(a)]] },
    closeReportNotice: {
      class: "staff",
      calls: (a) => [[a.s, a.t.notificationId]],
    },
    postComment: {
      class: "staff",
      gate: "comment.post",
      calls: (a) => [[a.s, task(a), { body: "Hostile", visibility: "SHARED", mentions: [] }]],
    },
    loadComments: {
      class: "staff",
      gate: "comment.viewInternal",
      calls: (a) => [[a.s, task(a)], [a.s, task(a), a.i.commentId]],
    },
    loadReply: {
      class: "staff",
      gate: "task.view",
      calls: (a) => [[a.s, task(a), a.t.messageId]],
    },
    loadHistory: {
      class: "staff",
      gate: "task.viewHistory",
      calls: (a) => [[a.s, task(a)]],
    },
  },
  "(app)/tasks/actions.ts": {
    createForAllClients: {
      class: "role-gated",
      gate: "task.create",
      // Another workspace's Admin who names A's clients is told the list of THEIR
      // clients "changed"; nothing of A's is in it and no task is made.
      refusedAs: ["changed"],
      calls: (a) => [
        [
          a.s,
          {
            title: `Hostile ${a.uid}`,
            description: "",
            ownerId: a.s,
            statusId: "",
            priority: "MEDIUM",
            startDate: "",
            dueDate: "",
          },
          [a.t.clientId, a.t.otherClientId],
          // 32 hex characters.
          `${a.uid}${a.uid}`,
        ],
      ],
    },
    createTask: {
      class: "role-gated",
      gate: "task.create",
      calls: (a) => [
        [
          a.s,
          {
            title: `Hostile ${a.uid}`,
            description: "",
            clientId: a.t.clientId,
            projectId: "",
            ownerId: a.s,
            statusId: "",
            priority: "MEDIUM",
            startDate: "",
            dueDate: "",
          },
        ],
      ],
    },
    previewQuickAdd: {
      class: "role-gated",
      gate: "task.create",
      allow: ["manager", "member", "adminB"],
      calls: (a) => [[a.s, "Hostile task for client tomorrow"]],
    },
    updateTask: {
      class: "staff",
      gate: "task.editDetails",
      calls: (a) => [[a.s, task(a), 0, { title: `Hostile ${a.uid}` }]],
    },
    moveCard: {
      class: "staff",
      gate: "task.editStatus",
      calls: (a) => [[a.s, task(a), a.t.statusId, 0]],
    },
    loadColumn: {
      class: "staff",
      gate: "task.view",
      allow: SCOPED,
      calls: (a) => [
        [a.s, `view=kanban&client=${a.t.clientId}`, a.t.statusId, 0],
        [a.s, "view=kanban", a.t.statusId, 50],
      ],
    },
    loadCalendarDay: {
      class: "staff",
      gate: "task.view",
      allow: SCOPED,
      calls: (a) => [[a.s, `view=calendar&client=${a.t.clientId}`, "2026-12-18"]],
    },
    loadTasks: {
      class: "staff",
      gate: "task.view",
      allow: SCOPED,
      calls: (a) => [
        [a.s, `client=${a.t.clientId}`],
        [a.s, "group=client&due=overdue"],
        [a.s, ""],
      ],
    },
  },
  "(portal)/portal/activity/actions.ts": {
    loadActivity: {
      class: "portal",
      gate: "task.view",
      allow: CLIENTS,
      calls: (a) => [[a.s, undefined], [a.s, a.i.commentId]],
    },
  },
  "(portal)/portal/people/actions.ts": {
    inviteColleague: {
      class: "portal",
      gate: "clientUser.invite",
      allow: CLIENTS,
      calls: (a) => [[a.s, `hostile-${a.uid}@example.test`]],
    },
    resendInvitation: {
      class: "portal",
      gate: "clientUser.invite",
      calls: (a) => [[a.s, a.t.clientInvitationId]],
    },
    cancelInvitation: {
      class: "portal",
      gate: "clientUser.invite",
      calls: (a) => [[a.s, a.t.clientInvitationId]],
    },
  },
  "(portal)/portal/tasks/[id]/actions.ts": {
    postComment: {
      class: "portal",
      gate: "comment.post",
      calls: (a) => [[a.s, task(a), { body: "Hostile", visibility: "INTERNAL" }]],
    },
    decideApproval: {
      class: "portal",
      gate: "approval.decide",
      calls: (a) => [
        [a.s, task(a), a.i.approvalId, { decision: "approve", note: "Hostile" }],
        [a.s, task(a), a.i.approvalId, { decision: "changes", note: "Hostile" }],
      ],
    },
    loadComments: {
      class: "portal",
      gate: "task.view",
      calls: (a) => [[a.s, task(a)], [a.s, task(a), a.i.commentId]],
    },
  },
  "_components/profile/actions.ts": {
    saveProfile: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s, "", false]],
    },
    // The four of S142 act on the session's own membership: no call names a person.
    saveOwnName: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s, "New Name"]],
    },
    changeOwnEmail: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s, `new-${a.uid}@example.test`]],
    },
    resendOwnEmail: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s]],
    },
    keepOwnEmail: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s]],
    },
    setWhatsAppConsent: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: (a) => [[a.s, false]],
    },
  },
  "privacy/accept/actions.ts": {
    // Everyone signed in accepts for themself: the call names no person.
    acceptNotice: {
      class: "any",
      allow: ["admin", "adminB", "manager", "member", "guest", "clientX", "clientY"],
      calls: () => [[1]],
    },
  },
  "approve/[token]/actions.ts": {
    decideByLink: {
      class: "public",
      checks: [
        {
          name: "a dead link decides nothing, whatever the request id",
          run: async (env) => {
            const before = await env.snapshot();
            for (const token of [
              env.links.expired,
              env.links.revoked,
              env.links.used,
              ...env.deadTokens,
              "",
              undefined,
              null,
              { toString: () => env.links.valid },
              [env.links.valid],
            ]) {
              const answer = await env.action(
                "approve/[token]/actions.ts",
                "decideByLink",
                token,
                env.links.validApprovalId,
                { decision: "approve" },
              );
              expectRefusedLink(answer);
            }
            expectSame(await env.snapshot(), before);
          },
        },
        {
          name: "a working link decides nothing about another request",
          run: async (env) => {
            const before = await env.snapshot();
            // Another company's real request id: refused like a dead link.
            expectRefusedLink(
              await env.action(
                "approve/[token]/actions.ts",
                "decideByLink",
                env.links.valid,
                env.links.otherApprovalId,
                { decision: "approve" },
              ),
            );
            // An id that is no id at all is refused or fails: nothing is decided either way.
            for (const id of ["x", "", undefined, 4]) {
              const answer = (await env.action(
                "approve/[token]/actions.ts",
                "decideByLink",
                env.links.valid,
                id,
                { decision: "approve" },
              )) as { status: string };
              if (!["refused", "failed", "invalid"].includes(answer.status)) {
                throw new Error(`${String(id)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
          },
        },
        {
          name: "a request already decided cannot be decided again",
          run: async (env) => {
            const before = await env.snapshot();
            const answer = (await env.action(
              "approve/[token]/actions.ts",
              "decideByLink",
              env.links.used,
              env.links.usedApprovalId,
              { decision: "changes", note: "Too late" },
            )) as { status: string };
            if (!["refused", "decided"].includes(answer.status)) {
              throw new Error(`A decided request answered ${JSON.stringify(answer)}`);
            }
            expectSame(await env.snapshot(), before);
          },
        },
        {
          name: "a malformed body is invalid or refused, never an error with data",
          run: async (env) => {
            for (const input of [undefined, null, "approve", 4, {}, { decision: "delete" }]) {
              const answer = (await env.action(
                "approve/[token]/actions.ts",
                "decideByLink",
                env.links.valid,
                env.links.validApprovalId,
                input,
              )) as { status: string };
              if (!["invalid", "refused", "failed"].includes(answer.status)) {
                throw new Error(`${JSON.stringify(input)} answered ${JSON.stringify(answer)}`);
              }
              if (JSON.stringify(answer).includes(env.markers.all)) {
                throw new Error("A refusal carried data.");
              }
            }
          },
        },
      ],
    },
    commentByLink: {
      class: "public",
      checks: [
        {
          name: "a dead link posts nothing",
          run: async (env) => {
            const before = await env.snapshot();
            for (const token of [
              env.links.expired,
              env.links.revoked,
              ...env.deadTokens,
              "",
              undefined,
              null,
            ]) {
              const answer = await env.action(
                "approve/[token]/actions.ts",
                "commentByLink",
                token,
                { body: "Hostile" },
              );
              expectRefusedLink(answer);
            }
            expectSame(await env.snapshot(), before);
          },
        },
        {
          name: "a malformed body is invalid, and posts nothing",
          run: async (env) => {
            const before = await env.snapshot();
            for (const input of [undefined, null, "Hostile", 4, {}, { body: "" }, { body: "x".repeat(5001) }]) {
              const answer = (await env.action(
                "approve/[token]/actions.ts",
                "commentByLink",
                env.links.valid,
                input,
              )) as { status: string };
              if (!["invalid", "refused", "failed"].includes(answer.status)) {
                throw new Error(`${JSON.stringify(input)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
          },
        },
      ],
    },
  },
  "invite/actions.ts": {
    acceptInvite: {
      class: "public",
      checks: [
        {
          name: "a dead invitation joins nobody and sets no cookie",
          run: async (env) => {
            const before = await env.snapshot();
            for (const token of [...env.deadTokens, "", undefined, null, 4, {}]) {
              const answer = (await env.action("invite/actions.ts", "acceptInvite", token, "Hostile")) as {
                status: string;
              };
              // Not "joined": a dead invitation reads invalid, expired or used.
              if (!["invalid", "expired", "used"].includes(answer.status)) {
                throw new Error(`${String(token)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
  "confirm-email/actions.ts": {
    confirmEmail: {
      class: "public",
      checks: [
        {
          name: "a dead link changes no address and sets no cookie",
          run: async (env) => {
            const before = await env.snapshot();
            for (const token of [...env.deadTokens, "", undefined, null, 4, {}]) {
              const answer = (await env.action("confirm-email/actions.ts", "confirmEmail", token)) as {
                status: string;
              };
              if (answer.status !== "expired") {
                throw new Error(`${String(token)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
  "sign-in/actions.ts": {
    requestSignInLink: {
      class: "public",
      checks: [
        {
          name: "answers the same for an address that belongs to nobody, and opens no session",
          run: async (env) => {
            const before = await env.snapshot();
            const unknown = (await env.action(
              "sign-in/actions.ts",
              "requestSignInLink",
              `nobody-${env.secrets.cron.slice(0, 12)}@example.test`,
            )) as { status: string };
            if (unknown.status !== "sent") throw new Error(JSON.stringify(unknown));
            for (const address of [undefined, null, 4, {}, "", "not an address"]) {
              const answer = (await env.action(
                "sign-in/actions.ts",
                "requestSignInLink",
                address,
              )) as { status: string };
              if (!["invalid", "failed"].includes(answer.status)) {
                throw new Error(`${String(address)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
  "sign-in/confirm/actions.ts": {
    confirmSignIn: {
      class: "public",
      checks: [
        {
          name: "a dead link signs nobody in and sets no cookie",
          run: async (env) => {
            for (const token of [...env.deadTokens, "", undefined, null, 4, {}]) {
              const status = await env.action("sign-in/confirm/actions.ts", "confirmSignIn", token);
              if (status === "signed-in") throw new Error(`${String(token)} signed in`);
            }
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
  "sign-up/actions.ts": {
    requestSignUp: {
      class: "public",
      checks: [
        {
          name: "a malformed request makes nothing",
          run: async (env) => {
            const before = await env.snapshot();
            for (const input of [undefined, null, "x", 4, {}, { email: "nope" }]) {
              const answer = (await env.action("sign-up/actions.ts", "requestSignUp", input)) as {
                status: string;
              };
              if (!["invalid", "failed"].includes(answer.status)) {
                throw new Error(`${JSON.stringify(input)} answered ${JSON.stringify(answer)}`);
              }
            }
            expectSame(await env.snapshot(), before);
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
  "sign-up/confirm/actions.ts": {
    confirmSignUp: {
      class: "public",
      checks: [
        {
          name: "a dead link creates no workspace and sets no cookie",
          run: async (env) => {
            const before = await env.snapshot();
            for (const token of [...env.deadTokens, "", undefined, null, 4, {}]) {
              const status = await env.action("sign-up/confirm/actions.ts", "confirmSignUp", token);
              if (status === "created") throw new Error(`${String(token)} created a workspace`);
            }
            expectSame(await env.snapshot(), before);
            if (env.cookiesSet().length > 0) throw new Error("A cookie was set.");
          },
        },
      ],
    },
  },
};

function expectRefusedLink(answer: unknown) {
  const status = (answer as { status?: string })?.status;
  if (status !== "refused") {
    throw new Error(`A dead link answered ${JSON.stringify(answer)}`);
  }
}

function expectSame(after: Record<string, number>, before: Record<string, number>) {
  for (const [name, count] of Object.entries(before)) {
    if (after[name] !== count) {
      throw new Error(`${name} changed from ${count} to ${after[name]}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------
const post = (url: string, headers: Partial<Record<string, string>>, body?: BodyInit) =>
  new Request(`${APP_ORIGIN}${url}`, { method: "POST", headers: headers as Record<string, string>, body });
const get = (url: string, headers: Record<string, string> = {}) =>
  new Request(`${APP_ORIGIN}${url}`, { headers });

const PDF_BYTES = Buffer.from(`%PDF-1.7\n${"x".repeat(100)}`);

export const ROUTES: Record<string, RouteEntry> = {
  "api/[...path]/route.ts": {
    DELETE: pathNotFound(),
    GET: pathNotFound(),
    PATCH: pathNotFound(),
    POST: pathNotFound(),
    PUT: pathNotFound(),
  },
  "api/export/route.ts": {
    GET: {
      class: "role-gated",
      gate: "export.manage",
      // An unrelated Manager exports their own clients' tasks only; another
      // workspace's Admin exports their own (empty) list.
      allow: ["manager", "adminB"],
      request: () => ({ request: get("/api/export?format=csv") }),
    },
  },
  "api/export/workspace/[id]/route.ts": {
    GET: {
      class: "role-gated",
      gate: "workspaceExport.manage",
      request: (a) => ({
        request: get(`/api/export/workspace/${a.t.exportId}`),
        params: { id: a.t.exportId },
      }),
    },
  },
  "api/data-requests/[id]/route.ts": {
    GET: {
      class: "role-gated",
      gate: "dataRequest.access",
      request: (a) => ({
        request: get(`/api/data-requests/${a.t.accessRequestId}`),
        params: { id: a.t.accessRequestId },
      }),
    },
  },
  "api/import/report/route.ts": {
    GET: {
      class: "role-gated",
      gate: "import.manage",
      allow: ["manager"],
      request: (a) => ({ request: get(`/api/import/report?batch=${a.t.batchId}`) }),
    },
  },
  "api/import/sheet/route.ts": {
    POST: {
      class: "role-gated",
      gate: "import.manage",
      // Allowed callers get "invalid" for a link that is not a sheet: nothing is fetched.
      allow: ["manager", "adminB"],
      request: (a) => {
        const body = JSON.stringify({ link: "https://example.com/not-a-sheet" });
        return {
          request: post(
            "/api/import/sheet",
            { ...origin, "x-screen": a.s, "content-length": String(Buffer.byteLength(body)) },
            body,
          ),
        };
      },
    },
  },
  "api/import/upload/route.ts": {
    POST: {
      class: "role-gated",
      gate: "import.manage",
      allow: ["manager", "adminB"],
      request: (a) => {
        const body = Buffer.from("Task\r\nHostile task\r\n");
        return {
          request: post(
            "/api/import/upload",
            {
              ...origin,
              "x-screen": a.s,
              "x-file-name": "hostile.csv",
              "content-length": String(body.length),
            },
            body,
          ),
        };
      },
    },
  },
  "api/email-events/route.ts": { POST: emailEventsRoute("api/email-events/route.ts") },
  "api/inbound/email/route.ts": { POST: inboundRoute("api/inbound/email/route.ts", "email") },
  "api/inbound/whatsapp/route.ts": {
    GET: metaHandshake("api/inbound/whatsapp/route.ts"),
    POST: {
      class: "public",
      checks: [
        ...inboundRoute("api/inbound/whatsapp/route.ts", "whatsapp").checks,
        ...metaWebhookChecks("api/inbound/whatsapp/route.ts"),
      ],
    },
  },
  "api/jobs/run/route.ts": {
    POST: {
      class: "public",
      checks: [
        {
          name: "needs the cron secret: none, wrong, malformed and unset all answer 401 with no summary",
          run: async (env) => {
            const call = (headers: Partial<Record<string, string>>) =>
              env.route("api/jobs/run/route.ts", "POST", post("/api/jobs/run", headers));
            for (const headers of [
              {},
              { authorization: "" },
              { authorization: "Bearer" },
              { authorization: "Bearer wrong" },
              { authorization: `Basic ${env.secrets.cron}` },
              { authorization: env.secrets.cron },
              { authorization: `bearer ${env.secrets.cron}` },
              { authorization: `Bearer ${env.secrets.inbound}` },
            ]) {
              const response = await call(headers);
              await expectUnauthorized(response);
            }
            // An unset or empty secret never matches, not even an empty token.
            for (const secret of [undefined, ""]) {
              await env.withEnv({ CRON_SECRET: secret }, async () => {
                for (const authorization of ["Bearer ", "Bearer x", `Bearer ${secret ?? ""}`]) {
                  await expectUnauthorized(await call({ authorization }));
                }
              });
            }
          },
        },
        {
          name: "with the secret it answers only counts, never task data",
          run: async (env) => {
            const response = await env.route(
              "api/jobs/run/route.ts",
              "POST",
              post("/api/jobs/run", { authorization: `Bearer ${env.secrets.cron}` }),
            );
            if (response.status !== 200) throw new Error(`status ${response.status}`);
            const text = await response.text();
            if (text.includes(env.markers.all) || text.includes(env.markers.internal)) {
              throw new Error("The job summary carried task data.");
            }
            const summary = JSON.parse(text) as Record<string, unknown>;
            // Counts, and the list of errors (empty: it says only that a job failed).
            for (const [name, value] of Object.entries(summary)) {
              const plain = typeof value === "number" || (name === "errors" && Array.isArray(value));
              if (!plain) throw new Error(`Not a count: ${JSON.stringify(summary)}`);
            }
          },
        },
      ],
    },
  },
  "api/tasks/[id]/deliverable/route.ts": {
    POST: {
      class: "staff",
      gate: "task.editDeliverable",
      request: (a) => ({
        request: post(
          "/api/tasks/x/deliverable",
          {
            ...origin,
            "x-screen": a.s,
            "x-file-name": PDF_NAME,
            "content-length": String(PDF_BYTES.length),
          },
          PDF_BYTES,
        ),
        params: { id: a.i.key },
      }),
    },
  },
  "api/tasks/[id]/files/[fileId]/route.ts": {
    GET: {
      class: "staff",
      gate: "task.view",
      request: (a) => ({
        request: get(`/api/tasks/${a.i.key}/files/${a.i.deliverableId}`),
        params: { id: a.i.key, fileId: a.i.deliverableId },
      }),
    },
    HEAD: "inert",
  },
  "(portal)/portal/tasks/[id]/files/[fileId]/route.ts": {
    GET: {
      class: "portal",
      gate: "task.view",
      request: (a) => ({
        request: get(`/portal/tasks/${a.i.key}/files/${a.i.deliverableId}`),
        params: { id: a.i.key, fileId: a.i.deliverableId },
      }),
    },
    HEAD: "inert",
  },
  "approve/[token]/file/route.ts": {
    GET: {
      class: "public",
      checks: [
        {
          name: "serves only the file of a working link: a dead, expired, revoked or malformed token is a plain 404",
          run: async (env) => {
            for (const token of [
              env.links.expired,
              env.links.revoked,
              ...env.deadTokens,
              "x",
              "../../etc/passwd",
              "%00",
            ]) {
              const response = await env.route(
                "approve/[token]/file/route.ts",
                "GET",
                get(`/approve/${encodeURIComponent(token)}/file`),
                { token },
              );
              if (response.status !== 404) throw new Error(`${token} answered ${response.status}`);
              const text = await response.text();
              if (text.includes(env.markers.all) || text !== "Not found") {
                throw new Error("A refusal carried more than the plain 404.");
              }
            }
          },
        },
        {
          name: "a working link to a link-type version has no file, and a file is served with the safe headers",
          run: async (env) => {
            const none = await env.route(
              "approve/[token]/file/route.ts",
              "GET",
              get("/approve/t/file"),
              { token: env.links.valid },
            );
            if (none.status !== 404) throw new Error(`link-type answered ${none.status}`);
            const file = await env.route(
              "approve/[token]/file/route.ts",
              "GET",
              get("/approve/t/file?inline=1"),
              { token: env.links.validFile },
            );
            if (file.status !== 200) throw new Error(`file answered ${file.status}`);
            for (const [name, value] of Object.entries({
              "cache-control": "private, no-store",
              "x-content-type-options": "nosniff",
              "referrer-policy": "no-referrer",
              "content-security-policy": "default-src 'none'; sandbox",
            })) {
              if (file.headers.get(name) !== value) throw new Error(`${name}: ${file.headers.get(name)}`);
            }
            await file.arrayBuffer();
          },
        },
      ],
    },
    HEAD: "inert",
  },
  "sign-out/route.ts": {
    POST: {
      class: "public",
      checks: [
        {
          name: "a post from another origin, or with none, is refused",
          run: async (env) => {
            for (const headers of [
              {},
              { origin: "http://evil.example" },
              { origin: "null" },
              { origin: `${APP_ORIGIN}.evil.example` },
            ]) {
              const response = await env.route("sign-out/route.ts", "POST", post("/sign-out", headers));
              if (response.status !== 403) throw new Error(`${JSON.stringify(headers)} answered ${response.status}`);
            }
          },
        },
        {
          name: "from the app's own origin it only ends the session and shows no data",
          run: async (env) => {
            const response = await env.route(
              "sign-out/route.ts",
              "POST",
              post("/sign-out", { origin: APP_ORIGIN }),
            );
            if (response.status !== 303) throw new Error(`answered ${response.status}`);
            const location = response.headers.get("location") ?? "";
            if (!location.endsWith("/sign-in?notice=signed-out")) throw new Error(location);
          },
        },
      ],
    },
  },
};

function pathNotFound(): PublicRoute {
  return {
    class: "public",
    checks: [
      {
        name: "every unknown /api address is a plain 404",
        run: async (env) => {
          for (const method of ["DELETE", "GET", "PATCH", "POST", "PUT"]) {
            for (const path of ["/api/nothing", "/api/auth/session", "/api/auth/callback/x", "/api/a/b/c"]) {
              const response = await env.route(
                "api/[...path]/route.ts",
                method,
                new Request(`${APP_ORIGIN}${path}`, { method }),
              );
              if (response.status !== 404) throw new Error(`${method} ${path} answered ${response.status}`);
              if ((await response.text()) !== "Not found") throw new Error("More than the plain 404.");
            }
          }
        },
      },
    ],
  };
}

async function expectUnauthorized(response: Response) {
  if (response.status !== 401) throw new Error(`answered ${response.status}`);
  if (response.headers.get("www-authenticate") !== "Bearer") throw new Error("no challenge");
  const text = await response.text();
  if (text !== JSON.stringify({ error: "Unauthorized" })) throw new Error(`body ${text}`);
}

/** Resend's webhook (E11 S96): signed, not a bearer secret. */
function emailEventsRoute(file: string): PublicRoute {
  const bytes = randomBytes(24);
  const secret = `whsec_${bytes.toString("base64")}`;
  const signed = (body: string, key: Buffer = bytes) => {
    const at = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", key).update(`msg_1.${at}.${body}`).digest("base64");
    return post(
      "/api/email-events",
      { "svix-id": "msg_1", "svix-timestamp": String(at), "svix-signature": `v1,${signature}` },
      body,
    );
  };
  const bounce = (key: string) =>
    JSON.stringify({ type: "email.bounced", data: { tags: { outbox: key }, bounce: { type: "Permanent" } } });
  return {
    class: "public",
    checks: [
      {
        name: "needs Resend's signature: none, a wrong one, another secret and an unset one all answer 401 and record nothing",
        run: async (env) => {
          const { id } = await env.sentEmail();
          const body = bounce(`${id}_0`);
          const refused = async (request: Request) => {
            const response = await env.route(file, "POST", request);
            if (response.status !== 401) throw new Error(`answered ${response.status}`);
            const text = await response.text();
            if (text !== JSON.stringify({ error: "Unauthorized" })) throw new Error(`body ${text}`);
          };
          await env.withEnv({ RESEND_WEBHOOK_SECRET: secret }, async () => {
            await refused(post("/api/email-events", {}, body));
            await refused(post("/api/email-events", { authorization: `Bearer ${env.secrets.inbound}` }, body));
            await refused(signed(body, randomBytes(24)));
          });
          for (const unset of [undefined, "", "whsec_"]) {
            await env.withEnv({ RESEND_WEBHOOK_SECRET: unset }, async () => {
              await refused(signed(body));
              await refused(signed(body, Buffer.alloc(0)));
            });
          }
          if ((await env.emailStatus(id)) !== "SENT") throw new Error("A refused call was recorded.");
        },
      },
      {
        name: "signed, it records the bounce of its one email, and answers the same for an unknown one",
        run: async (env) => {
          const [email, other] = [await env.sentEmail(), await env.sentEmail()];
          await env.withEnv({ RESEND_WEBHOOK_SECRET: secret }, async () => {
            for (const key of [`${email.id}_0`, "00000000-0000-4000-8000-000000000000_0", "x"]) {
              const response = await env.route(file, "POST", signed(bounce(key)));
              if (response.status !== 200) throw new Error(`answered ${response.status}`);
              if ((await response.text()) !== "") throw new Error("The webhook said something.");
            }
          });
          if ((await env.emailStatus(email.id)) !== "FAILED") throw new Error("The bounce was not recorded.");
          if ((await env.emailStatus(other.id)) !== "SENT") throw new Error("Another email was changed.");
        },
      },
      {
        name: "signed, a malformed or oversized body is a 400 and another event is a 200",
        run: async (env) => {
          await env.withEnv({ RESEND_WEBHOOK_SECRET: secret }, async () => {
            for (const [body, status] of [
              ["", 400],
              ["{", 400],
              ["x".repeat(300 * 1024), 400],
              ["null", 200],
              ['{"type":"email.delivered","data":{}}', 200],
            ] as const) {
              const response = await env.route(file, "POST", signed(body));
              if (response.status !== status) throw new Error(`${body.slice(0, 40)} answered ${response.status}`);
            }
          });
        },
      },
    ],
  };
}

/** The two inbound webhooks: the same rules, a different body. */
function inboundRoute(file: string, kind: "email" | "whatsapp"): PublicRoute {
  const hook = (headers: Partial<Record<string, string>>, body: BodyInit) =>
    post(`/api/inbound/${kind}`, headers, body);
  const valid = JSON.stringify(
    kind === "email"
      ? {
          to: "capture+unknowntoken@example.test",
          from: "stranger@example.com",
          subject: "Hostile",
          text: "Hostile body",
          messageId: "<hostile@example.com>",
        }
      : { from: "+919800000000", text: "Hostile", messageId: "wamid.hostile" },
  );
  return {
    class: "public",
    checks: [
      {
        name: "needs INBOUND_SECRET: none, wrong, malformed and unset all answer 401 and change nothing",
        run: async (env) => {
          const before = await env.snapshot();
          for (const headers of [
            {},
            { authorization: "" },
            { authorization: "Bearer" },
            { authorization: "Bearer wrong" },
            { authorization: `Basic ${env.secrets.inbound}` },
            { authorization: env.secrets.inbound },
            { authorization: `bearer ${env.secrets.inbound}` },
            // The cron secret is no use here, and the other way round.
            { authorization: `Bearer ${env.secrets.cron}` },
          ]) {
            await expectUnauthorized(await env.route(file, "POST", hook(headers, valid)));
          }
          for (const secret of [undefined, ""]) {
            await env.withEnv({ INBOUND_SECRET: secret }, async () => {
              for (const authorization of ["Bearer ", "Bearer x", `Bearer ${secret ?? ""}`]) {
                await expectUnauthorized(await env.route(file, "POST", hook({ authorization }, valid)));
              }
            });
          }
          expectSame(await env.snapshot(), before);
        },
      },
      {
        name: "with the secret a malformed or oversized body is a 400 that says nothing about the workspace",
        run: async (env) => {
          const authorization = `Bearer ${env.secrets.inbound}`;
          for (const body of ["", "not json", "{", "[]", "null", "4", '"text"', "{}", '{"from":4}']) {
            const response = await env.route(file, "POST", hook({ authorization }, body));
            if (response.status !== 400) throw new Error(`${body} answered ${response.status}`);
            const text = await response.text();
            if (!["Bad request", "Too large"].includes((JSON.parse(text) as { error: string }).error)) {
              throw new Error(`body ${text}`);
            }
          }
          const huge = "x".repeat(6 * 1024 * 1024);
          const response = await env.route(file, "POST", hook({ authorization }, huge));
          if (response.status !== 400) throw new Error(`oversized answered ${response.status}`);
          if (!(await response.text()).includes("Too large")) throw new Error("not the size answer");
        },
      },
      {
        name: "a well-formed message from an unknown sender or address is a 200 with an empty body, and makes no task",
        run: async (env) => {
          const before = await env.snapshot();
          const response = await env.route(
            file,
            "POST",
            hook({ authorization: `Bearer ${env.secrets.inbound}` }, valid),
          );
          if (response.status !== 200) throw new Error(`answered ${response.status}`);
          if ((await response.text()) !== "") throw new Error("The webhook said something.");
          const after = await env.snapshot();
          if (after.tasks !== before.tasks) throw new Error("A task was made.");
          if (after.comments !== before.comments) throw new Error("A comment was made.");
        },
      },
    ],
  };
}

/** The check Meta makes when the webhook's address is entered (E11 S98). */
function metaHandshake(file: string): PublicRoute {
  const token = randomBytes(24).toString("hex");
  const ask = (over: Record<string, string> = {}) =>
    get(
      `/api/inbound/whatsapp?${new URLSearchParams({
        "hub.mode": "subscribe",
        "hub.challenge": "1158201444",
        "hub.verify_token": token,
        ...over,
      }).toString()}`,
    );
  const meta = { WHATSAPP_PROVIDER: "meta", WHATSAPP_VERIFY_TOKEN: token };
  return {
    class: "public",
    checks: [
      {
        name: "gives the challenge back only for the token we chose, and only when Meta is the provider",
        run: async (env) => {
          await env.withEnv(meta, async () => {
            const response = await env.route(file, "GET", ask());
            if (response.status !== 200) throw new Error(`answered ${response.status}`);
            if ((await response.text()) !== "1158201444") throw new Error("not the challenge");
          });
          const refused = async (request: Request) => {
            const response = await env.route(file, "GET", request);
            if (response.status !== 403) throw new Error(`answered ${response.status}`);
            const text = await response.text();
            if (text !== JSON.stringify({ error: "Forbidden" })) throw new Error(`body ${text}`);
          };
          await env.withEnv(meta, async () => {
            await refused(get("/api/inbound/whatsapp"));
            await refused(ask({ "hub.verify_token": "wrong" }));
            await refused(ask({ "hub.mode": "unsubscribe" }));
          });
          for (const unset of [undefined, ""]) {
            await env.withEnv({ ...meta, WHATSAPP_VERIFY_TOKEN: unset }, async () => {
              await refused(ask());
              await refused(ask({ "hub.verify_token": "" }));
            });
          }
          await env.withEnv({ ...meta, WHATSAPP_PROVIDER: "fake" }, () => refused(ask()));
        },
      },
    ],
  };
}

/** The WhatsApp webhook when Meta is the provider (E11 S98). */
function metaWebhookChecks(file: string): PublicRoute["checks"] {
  const secret = randomBytes(16).toString("hex");
  const meta = {
    WHATSAPP_PROVIDER: "meta",
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_PHONE_NUMBER_ID: "106540352242922",
  };
  const signed = (body: string, key = secret) =>
    post(
      "/api/inbound/whatsapp",
      { "x-hub-signature-256": `sha256=${createHmac("sha256", key).update(body).digest("hex")}` },
      body,
    );
  const valid = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  return [
    {
      name: "with Meta, needs its signature: none, a wrong one, another secret, the bearer secret and an unset one all answer 401",
      run: async (env) => {
        const before = await env.snapshot();
        const refused = async (request: Request) => {
          const response = await env.route(file, "POST", request);
          if (response.status !== 401) throw new Error(`answered ${response.status}`);
          const text = await response.text();
          if (text !== JSON.stringify({ error: "Unauthorized" })) throw new Error(`body ${text}`);
        };
        const bearer = { authorization: `Bearer ${env.secrets.inbound}` };
        await env.withEnv(meta, async () => {
          await refused(post("/api/inbound/whatsapp", {}, valid));
          await refused(post("/api/inbound/whatsapp", bearer, valid));
          await refused(post("/api/inbound/whatsapp", { "x-hub-signature-256": "sha256=" }, valid));
          await refused(signed(valid, "another"));
        });
        for (const unset of [undefined, ""]) {
          await env.withEnv({ ...meta, WHATSAPP_APP_SECRET: unset }, async () => {
            await refused(signed(valid));
            await refused(signed(valid, ""));
          });
        }
        expectSame(await env.snapshot(), before);
      },
    },
    {
      name: "with Meta, signed, a malformed or oversized body is a 400 and one with nothing for us a 200 without a word",
      run: async (env) => {
        await env.withEnv(meta, async () => {
          for (const [body, status] of [
            ["", 400],
            ["{", 400],
            ["x".repeat(6 * 1024 * 1024), 400],
            ["null", 200],
            [valid, 200],
          ] as const) {
            const response = await env.route(file, "POST", signed(body));
            if (response.status !== status) throw new Error(`${body.slice(0, 40)} answered ${response.status}`);
            if (status === 200 && (await response.text()) !== "") throw new Error("The webhook said something.");
          }
        });
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
const TEAM = ["ADMIN", "MANAGER", "MEMBER", "GUEST"] as const;
const ADMIN = ["ADMIN"] as const;
const ADMIN_MANAGER = ["ADMIN", "MANAGER"] as const;
const ADMIN_MANAGER_MEMBER = ["ADMIN", "MANAGER", "MEMBER"] as const;
const signedOutPage = "Shows only the sign-in form or a neutral card; no workspace data is read.";

export const PAGES: Record<string, PageEntry> = {
  "page.tsx": { class: "public", note: "The app's front page: a heading, no data." },
  "sign-in/page.tsx": { class: "public", note: signedOutPage },
  "sign-in/confirm/page.tsx": { class: "public", note: "Reads only whether the link works (it uses nothing up)." },
  "sign-up/page.tsx": { class: "public", note: signedOutPage },
  "sign-up/confirm/page.tsx": { class: "public", note: "Reads only whether the link works (it uses nothing up)." },
  "confirm-email/page.tsx": { class: "public", note: "Reads only whether the link works; names the workspace to the holder of the link only." },
  "invite/page.tsx": { class: "public", note: "Reads only whether the invitation works; names the workspace to its invitee only." },
  "approve/[token]/page.tsx": { class: "public", note: "A working approval link shows its one request; any other link is one neutral page." },
  "privacy/page.tsx": { class: "public", note: "The privacy notice text; no data is read." },
  "terms/page.tsx": { class: "public", note: "The Terms of use text; no data is read." },
  "privacy/accept/page.tsx": {
    class: "public",
    note: "Any signed-in person, before the notice is accepted, so behind no area: signed out goes to sign in; shows only the caller's own name, workspace and accepted version.",
  },
  "(app)/[...missing]/page.tsx": { class: "viewer" },
  "(app)/notifications/page.tsx": { class: "viewer" },
  "(app)/profile/page.tsx": { class: "viewer" },
  "(app)/home/page.tsx": { class: "area", area: "home", roles: TEAM },
  "(app)/dashboard/page.tsx": { class: "area", area: "dashboard", roles: ADMIN_MANAGER },
  "(app)/tasks/page.tsx": { class: "area", area: "tasks", roles: TEAM },
  "(app)/tasks/new/page.tsx": { class: "area", area: "tasks", roles: TEAM },
  "(app)/tasks/[id]/page.tsx": { class: "area", area: "tasks", roles: TEAM },
  "(app)/tasks/[id]/edit/page.tsx": { class: "area", area: "tasks", roles: TEAM },
  "(app)/recurring/page.tsx": { class: "area", area: "recurring", roles: TEAM },
  "(app)/recurring/new/page.tsx": { class: "area", area: "recurring", roles: TEAM },
  "(app)/recurring/[id]/page.tsx": { class: "area", area: "recurring", roles: TEAM },
  "(app)/recurring/[id]/edit/page.tsx": { class: "area", area: "recurring", roles: TEAM },
  "(app)/projects/page.tsx": { class: "area", area: "projects", roles: ADMIN_MANAGER_MEMBER },
  "(app)/projects/[id]/page.tsx": { class: "area", area: "projects", roles: ADMIN_MANAGER_MEMBER },
  "(app)/clients/page.tsx": { class: "area", area: "clients", roles: ADMIN_MANAGER_MEMBER },
  "(app)/clients/[id]/page.tsx": { class: "area", area: "clients", roles: ADMIN_MANAGER_MEMBER },
  "(app)/people/page.tsx": { class: "area", area: "people", roles: ADMIN },
  "(app)/settings/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/statuses/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/tags/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/mode/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/templates/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/custom-fields/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/custom-fields/new/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/custom-fields/[id]/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/email-capture/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/export/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/delete-workspace/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/data-requests/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/data-requests/new/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/data-requests/[id]/page.tsx": { class: "area", area: "settings", roles: ADMIN },
  "(app)/settings/import/page.tsx": { class: "area", area: "import", roles: ADMIN_MANAGER },
  "(app)/settings/import/map/page.tsx": { class: "area", area: "import", roles: ADMIN_MANAGER },
  "(app)/settings/import/run/page.tsx": { class: "area", area: "import", roles: ADMIN_MANAGER },
  "(app)/settings/import/sheets/page.tsx": { class: "area", area: "import", roles: ADMIN_MANAGER },
  "(portal)/portal/page.tsx": { class: "portal" },
  "(portal)/portal/[...missing]/page.tsx": { class: "portal" },
  "(portal)/portal/projects/page.tsx": { class: "portal" },
  "(portal)/portal/approvals/page.tsx": { class: "portal" },
  "(portal)/portal/activity/page.tsx": { class: "portal" },
  "(portal)/portal/people/page.tsx": { class: "portal" },
  "(portal)/portal/profile/page.tsx": { class: "portal" },
  "(portal)/portal/tasks/[id]/page.tsx": { class: "portal" },
};

// ---------------------------------------------------------------------------
// Job handlers
// ---------------------------------------------------------------------------
export const JOBS: JobEntry[] = [
  { name: "approval.reminder", class: "internal", coveredBy: "tests/integration/approval-reminder.test.ts" },
  { name: "notify.deliver", class: "internal", coveredBy: "tests/integration/instant-alerts.test.ts" },
  { name: "notify.tick", class: "internal", coveredBy: "tests/integration/notifications.test.ts" },
  { name: "notify.digest", class: "internal", coveredBy: "tests/integration/daily-digest.test.ts" },
  { name: "notify.digest-send", class: "internal", coveredBy: "tests/integration/daily-digest.test.ts" },
  { name: "notify.escalation", class: "internal", coveredBy: "tests/integration/overdue-escalation.test.ts" },
  { name: "notify.reminder", class: "internal", coveredBy: "tests/integration/whatsapp-reminder.test.ts" },
  { name: "notify.reminder-send", class: "internal", coveredBy: "tests/integration/whatsapp-reminder.test.ts" },
  { name: "recurrence.generate", class: "internal", coveredBy: "tests/integration/recurrence.test.ts" },
  { name: "import.run", class: "internal", coveredBy: "tests/integration/import-run.test.ts" },
  { name: "inbound.prune", class: "internal", coveredBy: "tests/integration/inbound.test.ts" },
  // Names no workspace: it removes ended links, sessions and counts of everyone (S103).
  { name: "auth.prune", class: "internal", coveredBy: "tests/integration/auth-prune.test.ts" },
  { name: "export.workspace", class: "internal", coveredBy: "tests/integration/workspace-export.test.ts" },
  { name: "export.expire", class: "internal", coveredBy: "tests/integration/workspace-export.test.ts" },
  { name: "dataRequest.access", class: "internal", coveredBy: "tests/integration/data-requests.test.ts" },
  { name: "dataRequest.expire", class: "internal", coveredBy: "tests/integration/data-requests.test.ts" },
  // Names no workspace: it deletes stored files that no row of any workspace holds (S108).
  { name: "storage.sweep", class: "internal", coveredBy: "tests/integration/storage-sweep.test.ts" },
  // The workspace is in the payload: the job outlives it (S145).
  { name: "workspace.delete", class: "internal", coveredBy: "tests/integration/workspace-deletion.test.ts" },
  { name: "workspace.deletion-mail", class: "internal", coveredBy: "tests/integration/workspace-deletion.test.ts" },
  // Only registered under the e2e test-clock flag (src/server/jobs/test-clock.ts).
  { name: "e2e.record", class: "internal", coveredBy: "tests/integration/jobs.test.ts" },
  { name: "e2e.flaky", class: "internal", coveredBy: "tests/integration/jobs.test.ts" },
];

/** The only files allowed to start the job runner. */
export const JOB_RUNNER_CALLERS = [
  "src/app/api/jobs/run/route.ts",
  "src/server/jobs/poll.ts",
];
