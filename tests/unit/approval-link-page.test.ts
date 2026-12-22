// S44: the no-login page's pure parts. Opening it has no side effects (the page
// and the file route only read; deciding lives in the server actions), it makes
// no session or cookie, and what it is given is whitelisted field by field.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ApprovalLinkView } from "../../src/server/data";
import {
  failReadForTest,
  FORCED_READ_FAILURE_TOKEN,
} from "../../src/server/jobs/test-clock";
import { linkedApproval } from "../../src/server/portal/serialise";

const folder = join(__dirname, "..", "..", "src", "app", "approve", "[token]");
const read = (name: string) => readFileSync(join(folder, name), "utf8");

describe("opening the page has no side effects", () => {
  const WRITERS =
    /decideLinkedApproval|postLinkedComment|decideByApprovalLink|commentByApprovalLink|settleApproval|markUsed|revokeApprovalLinks/;

  it("the page and the file route only read", () => {
    for (const file of ["page.tsx", "file/route.ts", "unavailable.tsx", "parts.tsx", "error.tsx"]) {
      expect(read(file), file).not.toMatch(WRITERS);
    }
    expect(read("page.tsx")).not.toContain("./actions");
    // Only GET (and a refusing HEAD) are served: nothing is done by POST here.
    expect(read("file/route.ts")).not.toMatch(/export (async )?function (POST|PUT|PATCH|DELETE)/);
  });

  it("only the server actions write, and they are named for what they do", () => {
    const actions = read("actions.ts");
    expect(actions).toContain('"use server"');
    expect(actions).toMatch(/decideLinkedApproval/);
    expect(actions).toMatch(/postLinkedComment/);
  });

  it("makes no session and no cookie, and signs nobody in", () => {
    for (const file of ["page.tsx", "actions.ts", "file/route.ts", "decision.tsx", "parts.tsx"]) {
      expect(read(file), file).not.toMatch(
        /cookies\(|set-cookie|requireActor|getActor|requireViewer|signIn|createSession|PortalPage|portal-shell/i,
      );
    }
  });

  it("is not indexed, sent on or kept", () => {
    const page = read("page.tsx");
    expect(page).toContain("index: false");
    expect(page).toContain('referrer: "no-referrer"');
    const config = readFileSync(
      join(__dirname, "..", "..", "next.config.ts"),
      "utf8",
    );
    expect(config).toContain('"/approve/:path*"');
    expect(config).toContain('{ key: "Referrer-Policy", value: "no-referrer" }');
    expect(config).toContain("noindex");
    expect(config).toContain("no-store");
    expect(read("file/route.ts")).toContain('"referrer-policy": "no-referrer"');
  });
});

describe("linkedApproval", () => {
  const view: ApprovalLinkView = {
    workspaceName: "Brightlane Studio",
    company: "Acme Retail",
    recipientName: "Anita Rao",
    approval: {
      id: "a1",
      status: "APPROVED",
      requestedAt: new Date("2026-12-09T09:58:00Z"),
      requestedByName: "Neha Iyer",
      decidedAt: new Date("2026-12-09T10:05:00Z"),
      decidedVia: "TOKEN",
      decidedBy: { membershipId: "m-rohan", name: "Rohan Kulkarni", role: "CLIENT" },
    },
    task: { number: 12, title: "Homepage design, round 2", dueDate: new Date("2026-12-11T00:00:00Z") },
    deliverable: {
      id: "d3",
      version: 3,
      kind: "FILE",
      url: null,
      fileName: "homepage-round2-v3.pdf",
      size: 2_400_000,
      storageKey: "0123456789abcdef0123456789abcdef",
    },
  };

  it("names every field and nothing else: no storage key, address, note or history", () => {
    const page = linkedApproval(view, "m-anita");
    expect(Object.keys(page).sort()).toEqual([
      "decision",
      "dueDate",
      "id",
      "key",
      "sentAt",
      "sentBy",
      "source",
      "state",
      "title",
      "version",
      "viewer",
      "workspaceName",
    ]);
    expect(JSON.stringify(page)).not.toContain("0123456789abcdef");
    expect(page.source).toEqual({
      kind: "file",
      name: "homepage-round2-v3.pdf",
      type: "PDF",
      size: 2_400_000,
      preview: "pdf",
    });
  });

  it("says who decided, how and when, whether it was the recipient or a colleague, never the note", () => {
    expect(linkedApproval(view, "m-anita").decision).toEqual({
      by: "Rohan Kulkarni",
      company: "Acme Retail",
      byLink: true,
      you: false,
      at: "9 Dec 2026, 15:35 IST",
    });
    expect(linkedApproval(view, "m-rohan").decision?.you).toBe(true);
    const withNote = { ...view, approval: { ...view.approval, note: "SECRET" } };
    expect(JSON.stringify(linkedApproval(withNote, "m-anita"))).not.toContain("SECRET");
  });

  it("gives the workspace's day and names the zone; the due date is not moved (S106)", () => {
    // 02:00 on 9 Dec in India; still 8 Dec in UTC.
    const late = {
      ...view,
      approval: {
        ...view.approval,
        requestedAt: new Date("2026-12-08T20:30:00Z"),
        decidedAt: new Date("2026-12-31T18:30:00Z"),
      },
    };
    expect(linkedApproval(late, "m-anita")).toMatchObject({
      sentAt: "9 Dec 2026, 02:00 IST",
      decision: { at: "1 Jan 2027, 00:00 IST" },
      dueDate: "2026-12-11",
    });
  });

  it("a team decision names no company and is not by link", () => {
    const staff: ApprovalLinkView = {
      ...view,
      approval: {
        ...view.approval,
        decidedVia: "PORTAL",
        decidedBy: { membershipId: "m-admin", name: null, role: "ADMIN" },
      },
    };
    expect(linkedApproval(staff, "m-anita").decision).toMatchObject({
      by: "Team member",
      company: null,
      byLink: false,
    });
  });

  it("a waiting request has no decision and the link version shows its host", () => {
    const waiting: ApprovalLinkView = {
      ...view,
      approval: { ...view.approval, status: "PENDING", decidedAt: null, decidedVia: null, decidedBy: null },
      deliverable: { ...view.deliverable, kind: "LINK", url: "https://www.figma.com/file/8Qk2/x", fileName: null, size: null, storageKey: null },
    };
    const page = linkedApproval(waiting, "m-anita");
    expect(page.state).toBe("waiting");
    expect(page.decision).toBeNull();
    expect(page.dueDate).toBe("2026-12-11");
    expect(page.source).toEqual({ kind: "link", url: "https://www.figma.com/file/8Qk2/x", host: "www.figma.com" });
  });
});

describe("the e2e-only forced read failure", () => {
  it("fails only under the flag and only for its own token", () => {
    expect(() => failReadForTest(FORCED_READ_FAILURE_TOKEN, {})).not.toThrow();
    expect(() => failReadForTest("a".repeat(64), { E2E_TEST_CLOCK: "1" })).not.toThrow();
    expect(() =>
      failReadForTest(FORCED_READ_FAILURE_TOKEN, { E2E_TEST_CLOCK: "1" }),
    ).toThrow();
  });
});
