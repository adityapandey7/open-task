// S106 and S136: the settings screens that word an instant themselves, drawn with
// one at 20:30 UTC on 8 Dec 2026, which is 02:00 on 9 Dec in India.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RequestPanel } from "@/app/(app)/settings/data-requests/[id]/request-panel";
import { CaptureView } from "@/app/(app)/settings/email-capture/capture-view";
import { ExportPanel } from "@/app/(app)/settings/export/export-panel";
import { ImportRun } from "@/app/(app)/settings/import/run/import-run";
import type { CaptureSettings } from "@/server/work/capture";
import type { DetailView } from "@/server/work/data-requests";
import type { RunView } from "@/server/work/import-run";
import type { ExportView } from "@/server/work/workspace-export";

// Drawing a screen calls none of these, and the real ones need a server.
vi.mock("@/app/(app)/settings/data-requests/actions", () => ({}));
vi.mock("@/app/(app)/settings/email-capture/actions", () => ({}));
vi.mock("@/app/(app)/settings/export/actions", () => ({}));
vi.mock("@/app/(app)/settings/import/run/actions", () => ({}));

const LATE = "2026-12-08T20:30:00Z";
/** 23:59 on 8 Dec in India: the same UTC date as LATE, the day before here. */
const BEFORE = "2026-12-08T18:29:00Z";

describe("the export page (S136)", () => {
  const view: ExportView = {
    phase: "ready",
    id: "e1",
    requestedBy: "Priya Sharma",
    mine: true,
    startedAt: BEFORE,
    finishedAt: LATE,
    expiresAt: "2026-12-15T20:30:00Z",
    fileName: "studio-export.zip",
    size: 1000,
    sizeText: "1 KB",
    contains: "3 records",
    step: "packing",
    progress: 100,
    filesDone: 0,
    filesTotal: 0,
    failure: null,
    reference: null,
    workspaceName: "Studio",
  };
  const draw = (over: Partial<ExportView> = {}) =>
    renderToStaticMarkup(<ExportPanel screen="s" initial={{ ...view, ...over }} />);

  it("shows when it finished and when its link ends in local time", () => {
    const html = draw();
    expect(html).toContain("9 Dec 2026, 02:00");
    expect(html).toContain("16 Dec 2026, 02:00");
    expect(html).not.toContain("UTC");
  });

  it("says the local day it expired and the local time another began", () => {
    expect(draw({ phase: "expired", expiresAt: LATE })).toContain("Last export expired on 9 Dec 2026.");
    expect(draw({ phase: "preparing", mine: false, startedAt: LATE })).toContain("started it at 02:00.");
  });
});

describe("a personal data request (S136)", () => {
  const view: DetailView = {
    id: "r1",
    reference: "DR-1",
    kind: "ACCESS",
    phase: "expired",
    person: "Meera Iyer",
    role: "Member",
    erased: false,
    confirmEmail: null,
    runBy: "Priya Sharma",
    mine: true,
    startedAt: BEFORE,
    finishedAt: BEFORE,
    expiresAt: LATE,
    fileName: "meera-access.zip",
    sizeText: "1 KB",
    contains: "3 records",
    step: "packing",
    progress: 100,
    failure: null,
    summary: null,
  };

  it("shows its times in local time", () => {
    const html = renderToStaticMarkup(<RequestPanel screen="s" initial={view} />);
    expect(html).toContain("8 Dec 2026, 23:59");
    expect(html).toContain("Access copy expired on 9 Dec 2026.");
    expect(html).not.toContain("UTC");
  });
});

describe("the import page (S106)", () => {
  const run: RunView = {
    id: "b1",
    fileName: "tasks.csv",
    fileKind: "CSV",
    rowCount: 1,
    phase: "done",
    counts: { rows: 1, created: 1, skipped: 0, failed: 0, already: 0, pending: 0 },
    willCreate: 1,
    mappedBy: null,
    startedBy: null,
    startedAt: BEFORE,
    finishedAt: LATE,
    repeat: null,
    limitedTo: null,
    skipped: [],
    stoppedFor: null,
  };
  const draw = (over: Partial<RunView>) =>
    renderToStaticMarkup(
      <ImportRun screen="s" admin workspace="Studio" initial={{ ...run, ...over }} />,
    );

  it("says when it finished, and the local day of an earlier import", () => {
    expect(draw({})).toContain("Finished 9 Dec 2026, 02:00.");
    const again = draw({
      phase: "confirm",
      finishedAt: null,
      repeat: { at: LATE, by: "Neha Iyer", created: 1 },
    });
    expect(again).toContain("The same file was imported on 9 Dec 2026 by Neha Iyer");
  });
});

describe("the email capture page (S106)", () => {
  const settings: CaptureSettings = {
    workspace: { id: "a1", email: "capture+x@in.example.test", active: true },
    projects: [],
    senders: [
      { id: "s1", kind: "EMAIL", value: "a@example.test", mappedTo: null, createdAt: new Date(LATE) },
    ],
    clients: [],
    people: [],
    unmatched: {
      rows: [
        {
          id: "u1",
          receivedAt: new Date(LATE),
          senderHash: "0123abcd",
          outcome: "UNMATCHED",
          reason: "no_match",
          channel: "EMAIL",
          sentTo: "Workspace",
          taskKey: null,
        },
      ],
      total: 1,
    },
  };

  it("dates a message and a sender in local time", () => {
    const html = renderToStaticMarkup(<CaptureView screen="s" settings={settings} />);
    expect(html).toContain('<td data-l="Received">9 Dec 2026, 02:00</td>');
    expect(html).toContain("9 Dec 2026</");
    expect(html).not.toContain("8 Dec 2026");
  });
});
