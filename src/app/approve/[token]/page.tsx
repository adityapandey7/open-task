// Approve from a link, with no sign-in (S44 mockup): /approve/<token>. The token
// names one request and one recipient and creates no session and no cookie.
// Opening the page changes nothing, so a preview bot or mail scanner decides
// nothing; only the server actions beside it do. A link that does not work, for
// any reason, shows one neutral page that says nothing about the request.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { failReadForTest } from "@/server/jobs/test-clock";
import { getLinkedApproval } from "@/server/portal/link";
import { LinkDecision } from "./decision";
import { Unavailable } from "./unavailable";
import { DecidedPage, LinkBar, LinkFooter, NeutralBar } from "./parts";

export const metadata: Metadata = {
  title: "Approval request",
  // The address holds the token: never indexed, never sent on to another site.
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

type Props = { params: Promise<{ token: string }> };

export default function ApproveByLinkPage({ params }: Props) {
  return (
    <Suspense fallback={<Loading />}>
      <Approve params={params} />
    </Suspense>
  );
}

/** Mockup state 4: nothing identifies the request until the link is judged. */
function Loading() {
  return (
    <div className="lpage" aria-busy="true">
      <NeutralBar />
      {/* Not a landmark: the page's own <main> streams in beside it. */}
      <div className="pmain lmain">
        <span className="skel" style={{ width: "60%", height: 44 }} />
        <span className="skel" style={{ width: "40%" }} />
        <div className="panel" style={{ marginTop: 16 }}>
          <span className="skel" style={{ width: "30%" }} />
          <span className="skel" style={{ width: "70%", height: 24 }} />
          <span className="skel blk" />
          <span className="skel" style={{ width: "90%" }} />
        </div>
        <p className="hint" role="status">
          Loading your approval request...
        </p>
      </div>
    </div>
  );
}

async function Approve({ params }: Props) {
  const { token } = await params;
  await connection();
  // A failure here is the error page (could not load), never "does not work".
  failReadForTest(token);
  const approval = await getLinkedApproval(token);
  if (!approval) {
    return (
      <div className="lpage">
        <NeutralBar />
        <Unavailable />
        <LinkFooter />
      </div>
    );
  }
  return (
    <div className="lpage">
      <LinkBar agency={approval.workspaceName} />
      {approval.state === "waiting" ? (
        <LinkDecision token={token} approval={approval} />
      ) : (
        <DecidedPage approval={approval} />
      )}
      <LinkFooter agency={approval.workspaceName} />
    </div>
  );
}
