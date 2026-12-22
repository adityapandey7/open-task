// The privacy notice gate (S92): shown once after first sign-in, and again after
// a new version, before any workspace page. requireActor sends people here; this
// page does not call it, or it would send them back. It is the one signed-in page
// without the shell.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { consentMoment } from "@/lib/profile";
import {
  allowedNext,
  changeSummary,
  effectiveLabel,
  needsNotice,
} from "@/lib/privacy-notice";
import { forWorkspace } from "@/server/data";
import { getOwnPrivacy } from "@/server/auth/privacy";
import { ROLE_LABELS } from "@/server/policy/areas";
import {
  currentNoticeVersion,
  getActor,
  SIGN_IN_REQUIRED_PATH,
} from "@/server/auth/session";
import { PORTAL_PATH } from "@/server/auth/viewer";
import {
  NoticeBody,
  PlaceholderNote,
  VersionRow,
} from "../notice-parts";
import { AcceptForm } from "./accept-form";

export const metadata: Metadata = {
  title: "Privacy notice - Open Task",
  robots: { index: false, follow: false },
};

export default function AcceptPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<Loading />}>
      <Accept searchParams={searchParams} />
    </Suspense>
  );
}

function Loading() {
  return (
    <div className="pnpage" aria-busy="true">
      <header className="pnbar">
        <span className="pnbrand">Open Task</span>
      </header>
      <div className="pnmain">
        <div className="pncard card">
          <span className="skel" style={{ width: "70%", height: 32 }} />
          <span className="skel" style={{ width: "90%" }} />
          <span className="skel blk" />
          <p className="pnstatus" role="status">
            Loading the privacy notice...
          </p>
        </div>
      </div>
    </div>
  );
}

async function Accept({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const actor = (await getActor()) ?? redirect(SIGN_IN_REQUIRED_PATH);
  const client = actor.role === "CLIENT";
  // Only a listed first page is remembered; anything else is ignored.
  const next = allowedNext((await searchParams).next);
  const version = await currentNoticeVersion();
  const { accepted: before } = await getOwnPrivacy(actor);
  // Nothing to accept: someone who opens this address by hand goes on.
  if (!needsNotice(before?.version, version)) {
    redirect(next ?? (client ? PORTAL_PATH : "/home"));
  }
  const { name: workspaceName } = await forWorkspace(actor).workspace.get();
  const first = actor.name?.trim().split(/\s+/)[0] || "Hello";
  const updated = before !== null;

  return (
    <div className="pnpage">
      <header className="pnbar">
        <span className="pnbrand">Open Task</span>
        <span className="pnws">
          {client ? `Client portal - ${workspaceName}` : workspaceName}
        </span>
        <span className="pnrole">{ROLE_LABELS[actor.role]}</span>
      </header>
      <main className="pnmain">
        <div className="pncard card">
          <h1>
            {updated
              ? "We updated our privacy notice"
              : "Before you start: our privacy notice"}
          </h1>
          <p className="pnlead">
            {updated
              ? `Please review the changes and accept version ${version} to keep using your workspace.`
              : `${first}, please read how ${workspaceName} and Open Task handle your personal data, then confirm to continue.`}
          </p>
          <PlaceholderNote short={updated} />
          {updated && before && (
            <dl className="pndiff">
              <dt>You accepted</dt>
              <dd>
                Version {before.version} on {consentMoment(before.at)}
              </dd>
              <dt>Now required</dt>
              <dd>
                Version {version}, effective {effectiveLabel()}
              </dd>
              <dt>What changed</dt>
              <dd>{changeSummary(version)}</dd>
            </dl>
          )}
          {!updated && <VersionRow version={version} />}
          <NoticeBody
            audience={client ? "client" : "staff"}
            label={`Privacy notice text${updated ? `, version ${version}` : ""}`}
          />
          <AcceptForm version={version} updated={updated} next={next} />
        </div>
      </main>
    </div>
  );
}
