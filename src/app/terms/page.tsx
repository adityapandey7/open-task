// The Terms of use, readable by anyone (S102 mockup state 6): the sign-up form
// links here. Nothing is recorded on this page and it asks for nothing.
import type { Metadata } from "next";
import { effectiveLabel } from "@/lib/privacy-notice";
import { TERMS_EFFECTIVE, TERMS_SECTIONS, TERMS_VERSION } from "@/lib/terms";
import { Brand } from "../_components/ui";
import { PlaceholderNote, VersionRow } from "../privacy/notice-parts";

export const metadata: Metadata = {
  title: "Terms of use - Open Task",
};

export default function Terms() {
  return (
    <main className="auth pnpublic">
      <Brand />
      <div className="card pncard">
        <h1>Terms of use</h1>
        <PlaceholderNote />
        <VersionRow
          version={TERMS_VERSION}
          detail={`Effective ${effectiveLabel(TERMS_EFFECTIVE)}`}
        />
        <div className="pnbody pnplain">
          {TERMS_SECTIONS.map((section) => (
            <div key={section.heading}>
              <h2>{section.heading}</h2>
              <p>{section.body}</p>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
