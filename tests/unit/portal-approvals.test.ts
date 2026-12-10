// S36: how the portal's inbox picks a preview, counts and words a request.
import { describe, expect, it } from "vitest";
import { attachment, inline } from "../../src/lib/content-disposition";
import {
  countLabel,
  isInline,
  parseTab,
  previewKind,
} from "../../src/lib/portal-approvals";
import type { InboxApproval } from "../../src/server/data";
import { portalApproval } from "../../src/server/portal/serialise";

describe("preview type selection", () => {
  it.each([
    ["proof.pdf", "pdf"],
    ["PROOF.PDF", "pdf"],
    ["banner.png", "image"],
    ["photo.JPG", "image"],
    ["photo.jpeg", "image"],
    ["anim.gif", "image"],
    ["pic.webp", "image"],
    ["deck.pptx", "download"],
    ["sheet.xlsx", "download"],
    ["notes.txt", "download"],
    ["data.csv", "download"],
    ["clip.mp4", "download"],
    ["page.svg", "download"],
    ["page.html", "download"],
    ["noextension", "download"],
    ["tricky.pdf.exe", "download"],
    ["", "download"],
  ])("%s is %s", (name, kind) => {
    expect(previewKind({ kind: "file", name })).toBe(kind);
  });

  it("never previews a link", () => {
    expect(previewKind({ kind: "link" })).toBe("link");
  });

  it("shows only images and PDF in the page", () => {
    expect(isInline("a.png")).toBe(true);
    expect(isInline("a.pdf")).toBe(true);
    expect(isInline("a.docx")).toBe(false);
    expect(isInline("a.svg")).toBe(false);
  });
});

describe("inbox helpers", () => {
  it("reads anything but decided as the first tab", () => {
    expect(parseTab("decided")).toBe("decided");
    for (const value of ["waiting", "", "DECIDED", undefined, null, 4, ["decided"]]) {
      expect(parseTab(value)).toBe("waiting");
    }
  });

  it("caps the nav count at 99+", () => {
    expect(countLabel(1)).toBe("1");
    expect(countLabel(99)).toBe("99");
    expect(countLabel(100)).toBe("99+");
  });

  it("offers a file for display under its own, safely encoded name", () => {
    expect(inline("a.png")).toBe(`inline; filename="a.png"; filename*=UTF-8''a.png`);
    expect(inline('x"\r\ny.png')).not.toMatch(/[\r\n]|"y/);
    expect(attachment("a.png").startsWith("attachment;")).toBe(true);
  });
});

const row = (over: Partial<InboxApproval> = {}): InboxApproval => ({
  id: "ap1",
  status: "PENDING",
  requestedAt: new Date("2026-12-09T09:00:00Z"),
  decidedAt: null,
  note: null,
  supersededByVersion: null,
  replacedAt: null,
  requestedBy: { name: " Neha Iyer " },
  decidedBy: null,
  deliverable: {
    id: "v3",
    version: 3,
    kind: "FILE",
    url: null,
    fileName: "homepage.pdf",
    size: 2_400_000,
  },
  task: {
    number: 12,
    title: "Homepage design",
    dueDate: new Date("2026-12-11T00:00:00Z"),
    status: { name: "Waiting for client", category: "WAITING", role: "CLIENT_REVIEW" },
    project: { name: "Website redesign" },
    awaiting: true,
  },
  ...over,
});

describe("a request as the client reads it", () => {
  it("is names, dates and a preview kind, in the client's words", () => {
    expect(portalApproval(row(), "me")).toEqual({
      id: "ap1",
      state: "waiting",
      key: "T-12",
      title: "Homepage design",
      project: "Website redesign",
      version: 3,
      versionId: "v3",
      sentBy: "Neha Iyer",
      sentOn: "9 Dec",
      sentAt: "9 Dec 2026, 09:00 UTC",
      dueDate: "2026-12-11",
      taskStatus: "Awaiting your approval",
      decision: null,
      replacedOn: null,
      replacedBy: null,
      source: { kind: "file", name: "homepage.pdf", type: "PDF", size: 2_400_000, preview: "pdf" },
    });
  });

  it("says who decided, as (you) only for the viewer, and keeps no email", () => {
    const decided = row({
      status: "APPROVED",
      decidedAt: new Date("2026-12-09T10:05:00Z"),
      decidedBy: { membershipId: "me", name: "Anita Rao" },
      note: "Fine",
      task: { ...row().task, awaiting: false },
    });
    expect(portalApproval(decided, "me")).toMatchObject({
      state: "approved",
      decision: { by: "Anita Rao", you: true, at: "9 Dec 2026, 10:05 UTC", note: "Fine" },
      taskStatus: "Waiting for client",
    });
    expect(portalApproval(decided, "other").decision?.you).toBe(false);
    expect(JSON.stringify(portalApproval(decided, "me"))).not.toContain("@");
  });

  it("tells replaced from withdrawn, and names a link by its host", () => {
    expect(
      portalApproval(
        row({ status: "SUPERSEDED", supersededByVersion: 4, replacedAt: new Date("2026-12-01T00:00:00Z") }),
        "me",
      ),
    ).toMatchObject({ state: "replaced", replacedBy: 4, replacedOn: "1 Dec 2026", decision: null });
    expect(portalApproval(row({ status: "SUPERSEDED" }), "me").state).toBe("withdrawn");
    const link = portalApproval(
      row({
        deliverable: {
          id: "v1",
          version: 1,
          kind: "LINK",
          url: "https://www.figma.com/file/8Qk2/x",
          fileName: null,
          size: null,
        },
      }),
      "me",
    );
    expect(link.source).toEqual({
      kind: "link",
      url: "https://www.figma.com/file/8Qk2/x",
      host: "www.figma.com",
    });
  });

  it("falls back to team member for a nameless sender", () => {
    expect(portalApproval(row({ requestedBy: { name: null } }), "me").sentBy).toBe("Team member");
  });
});
