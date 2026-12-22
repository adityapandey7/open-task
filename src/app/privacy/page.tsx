// The privacy notice, readable by anyone (S92 mockup state 7): the emailed
// approval page links here. Nothing is recorded on this page and it asks for
// nothing; accepting happens on /privacy/accept after signing in.
import type { Metadata } from "next";
import {
  noticeSections,
  PRIVACY_NOTICE_VERSION,
} from "@/lib/privacy-notice";
import { Brand } from "../_components/ui";
import { PlaceholderNote, VersionRow } from "./notice-parts";

export const metadata: Metadata = {
  title: "Privacy notice - Open Task",
};

export default function PrivacyNotice() {
  return (
    <main className="auth pnpublic">
      <Brand />
      <div className="card pncard">
        <h1>Privacy notice</h1>
        <PlaceholderNote />
        <VersionRow version={PRIVACY_NOTICE_VERSION} />
        <div className="pnbody pnplain">
          {noticeSections("staff").map((section) => (
            <div key={section.heading}>
              <h2>{section.heading}</h2>
              <p>{section.body}</p>
            </div>
          ))}
          <h2 className="pnsub">If you use the client portal</h2>
          {noticeSections("client").map((section) => (
            <div key={`client-${section.heading}`}>
              <h3>{section.heading}</h3>
              <p>{section.body}</p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
