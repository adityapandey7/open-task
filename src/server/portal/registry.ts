// Every client-facing server function, with a probe that asks for something the
// caller must not get. tests/unit/portal-registry.test.ts fails when a function
// exported by a portal module is missing here, and
// tests/integration/portal-scope.test.ts runs every probe as a client user
// against another company's, another workspace's and Internal records.
// A probe returns what the function returns; "nothing" is null.
import { randomBytes } from "node:crypto";
import { hashApprovalLinkToken } from "../auth/approval-links";
import { forWorkspace } from "../data";
import type { Db, WorkActor } from "../work/actor";
import {
  decideLinkedApproval,
  getLinkedApproval,
  openLinkedFile,
  postLinkedComment,
} from "./link";
import {
  getPortalActivity,
  getPortalApproval,
  getPortalApprovalCount,
  getPortalApprovals,
  getPortalComments,
  getPortalCompany,
  getPortalDecision,
  getPortalDeliverable,
  getPortalHome,
  getPortalProjects,
  getPortalSubtasks,
  getPortalTask,
} from "./read";
import {
  cancelPortalInvitation,
  getPortalPeople,
  invitePortalColleague,
  resendPortalInvitation,
} from "./people";
import { openPortalFile } from "./files";
import { decidePortalApproval, postPortalComment } from "./write";

/** Ids of records the probing client user must not reach. */
export interface ForeignTargets {
  /** A short ID such as "T-7". */
  taskKey: string;
  /** A comment of that task (or of another one: the cursor must not work). */
  commentId: string;
  /** A client company that is not the prober's. */
  clientId: string;
  /** A pending invitation that the prober did not send. */
  invitationId: string;
  /** A request of another company, or one about a version never shared. */
  approvalId: string;
  /** A version of that task. */
  versionId: string;
}

export interface PortalEntry {
  probe: (
    actor: WorkActor,
    foreign: ForeignTargets,
    db: Db,
  ) => Promise<unknown>;
  /**
   * True for a function that answers only about the actor's own company and
   * takes no id, so that its probe cannot ask about anyone else's.
   */
  ownCompanyOnly?: boolean;
}

/**
 * A link as a forger would have it: it names the probing user and a request
 * the user must not decide, and is stored as if the team had made it. The
 * functions that take a link must still find nothing. When the database
 * refuses it (no such request in this workspace), the token names nothing.
 */
async function forgedLink(
  actor: WorkActor,
  approvalId: string,
  db: Db,
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  try {
    await forWorkspace(actor, db).transaction((tx) =>
      tx.approvalLinks.create({
        approvalId,
        membershipId: actor.membershipId,
        tokenHash: hashApprovalLinkToken(token),
        expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      }),
    );
  } catch {
    // The token is then unknown, which answers the same.
  }
  return token;
}

export const PORTAL_REGISTRY = {
  getPortalCompany: {
    probe: (actor, _foreign, db) => getPortalCompany(actor, db),
    ownCompanyOnly: true,
  },
  getPortalProjects: {
    probe: (actor, _foreign, db) => getPortalProjects(actor, db),
    ownCompanyOnly: true,
  },
  // Counts and lists of the actor's own company only; takes no id.
  getPortalHome: {
    probe: (actor, _foreign, db) => getPortalHome(actor, db),
    ownCompanyOnly: true,
  },
  // The Activity log of the actor's own company (S39). Takes no id, only a
  // cursor: a guessed one, a foreign id used as one and a malformed one all
  // answer null. The tests seed Internal records and other companies' events.
  getPortalActivity: {
    probe: async (actor, foreign, db) => ({
      first: await getPortalActivity(actor, undefined, db),
      byForeignId: await getPortalActivity(
        actor,
        `1:1:${foreign.commentId}`,
        db,
      ),
      byGarbage: await getPortalActivity(actor, "not a cursor", db),
    }),
    ownCompanyOnly: true,
  },
  getPortalTask: {
    probe: (actor, foreign, db) => getPortalTask(actor, foreign.taskKey, db),
  },
  // Shared subtasks of a Shared task (E08 S64): nothing for an Internal, another
  // company's or another workspace's task, and none for an Internal subtask.
  getPortalSubtasks: {
    probe: (actor, foreign, db) => getPortalSubtasks(actor, foreign.taskKey, db),
  },
  // A write: refused for every task the probing client user may not comment on.
  postPortalComment: {
    probe: (actor, foreign, db) =>
      postPortalComment(actor, foreign.taskKey, { body: "Probe" }, db),
  },
  getPortalComments: {
    probe: async (actor, foreign, db) => ({
      byKey: await getPortalComments(actor, foreign.taskKey, undefined, db),
      byCursor: await getPortalComments(
        actor,
        foreign.taskKey,
        foreign.commentId,
        db,
      ),
    }),
  },
  getPortalDeliverable: {
    probe: (actor, foreign, db) =>
      getPortalDeliverable(actor, foreign.taskKey, db),
  },
  getPortalApprovalCount: {
    probe: (actor, _foreign, db) => getPortalApprovalCount(actor, db),
    ownCompanyOnly: true,
  },
  // Both tabs; the lists are the viewer's own company's and nothing else.
  getPortalApprovals: {
    probe: async (actor, _foreign, db) => ({
      waiting: await getPortalApprovals(actor, "waiting", db),
      decided: await getPortalApprovals(actor, "decided", db),
    }),
    ownCompanyOnly: true,
  },
  getPortalApproval: {
    probe: (actor, foreign, db) =>
      getPortalApproval(actor, foreign.approvalId, db),
  },
  getPortalDecision: {
    probe: (actor, foreign, db) => getPortalDecision(actor, foreign.taskKey, db),
  },
  // A write: refused (and nothing recorded) for every request the probing
  // client user may not decide, whatever task or request id is named.
  decidePortalApproval: {
    probe: async (actor, foreign, db) => ({
      onTask: await decidePortalApproval(
        actor,
        foreign.taskKey,
        foreign.approvalId,
        { decision: "approve", note: "Probe" },
        db,
      ),
      guessed: await decidePortalApproval(
        actor,
        foreign.taskKey,
        "00000000-0000-4000-8000-000000000000",
        { decision: "changes", note: "Probe" },
        db,
      ),
    }),
  },
  // The file route's function: nothing, however the file is asked for.
  openPortalFile: {
    probe: async (actor, foreign, db) => {
      const refusing = () => {
        throw new Error("storage was reached");
      };
      return openPortalFile(
        actor,
        foreign.taskKey,
        foreign.versionId,
        db,
        refusing,
      );
    },
  },
  // The no-login page (S44). These take a link, not an actor: the probe forges
  // one for the probing user against a request that is not theirs to decide.
  getLinkedApproval: {
    probe: async (actor, foreign, db) =>
      getLinkedApproval(await forgedLink(actor, foreign.approvalId, db), db),
  },
  decideLinkedApproval: {
    probe: async (actor, foreign, db) => {
      const token = await forgedLink(actor, foreign.approvalId, db);
      return {
        onRequest: await decideLinkedApproval(
          token,
          foreign.approvalId,
          { decision: "approve", note: "Probe" },
          db,
        ),
        guessed: await decideLinkedApproval(
          token,
          "00000000-0000-4000-8000-000000000000",
          { decision: "changes", note: "Probe" },
          db,
        ),
      };
    },
  },
  postLinkedComment: {
    probe: async (actor, foreign, db) =>
      postLinkedComment(
        await forgedLink(actor, foreign.approvalId, db),
        { body: "Probe" },
        db,
      ),
  },
  openLinkedFile: {
    probe: async (actor, foreign, db) =>
      openLinkedFile(
        await forgedLink(actor, foreign.approvalId, db),
        db,
        () => {
          throw new Error("storage was reached");
        },
      ),
  },
  getPortalPeople: {
    probe: (actor, _foreign, db) => getPortalPeople(actor, db),
    ownCompanyOnly: true,
  },
  // A write: a forged company or role is refused, and nothing is created.
  invitePortalColleague: {
    probe: (actor, foreign, db) =>
      invitePortalColleague(
        actor,
        {
          email: `probe-${foreign.invitationId.slice(0, 8)}@probe.example`,
          clientId: foreign.clientId,
          role: "ADMIN",
        },
        db,
      ),
  },
  resendPortalInvitation: {
    probe: (actor, foreign, db) =>
      resendPortalInvitation(actor, foreign.invitationId, db),
  },
  cancelPortalInvitation: {
    probe: (actor, foreign, db) =>
      cancelPortalInvitation(actor, foreign.invitationId, db),
  },
} satisfies Record<string, PortalEntry>;

export type PortalFunction = keyof typeof PORTAL_REGISTRY;
