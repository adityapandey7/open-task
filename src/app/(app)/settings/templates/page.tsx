import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { requireViewer } from "@/server/auth/viewer";
import { failReadForTest, testClockEnabled } from "@/server/jobs/test-clock";
import { getTemplatePicker } from "@/server/work/template-setup";
import { AreaPage } from "../../_components/area-page";
import { TemplatePicker } from "./template-picker";
import { TemplatesLoading } from "./loading-templates";

export const metadata: Metadata = {
  title: "Start from a template - Open Task",
};

type Search = { setup?: string; probe?: string };

const NO_TEMPLATES_PROBE = "e2e-no-templates";

export default function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <AreaPage
      area="settings"
      fallback={<TemplatesLoading />}
      denied={<TemplatesDenied />}
    >
      {(viewer) => <Templates viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

async function Templates({
  viewer: { actor, workspaceName },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  // Under the test flag only: lets a test see the failed read.
  failReadForTest(search.probe);
  const picker = await getTemplatePicker(actor);
  if (!picker || picker.status === "denied") return <TemplatesDenied />;
  // Under the test flag only: shows what a deployment with no template shows.
  const none = testClockEnabled() && search.probe === NO_TEMPLATES_PROBE;
  return (
    <TemplatePicker
      viewer={actor.membershipId}
      workspaceName={workspaceName}
      templates={none ? [] : picker.templates}
      existing={picker.existing}
      hasData={picker.hasData}
      advanced={picker.advanced}
      setup={search.setup === "1"}
    />
  );
}

/** Anyone who is not an Admin (mockup 14): why, and who can do it. */
async function TemplatesDenied() {
  const { actor } = await requireViewer();
  const picker = await getTemplatePicker(actor);
  const adminName =
    picker?.status === "denied" ? picker.adminName : null;
  return (
    <div className="tp">
      <div className="phead">
        <div>
          <h1>Start from a template</h1>
        </div>
      </div>
      <section className="tp-gate" role="region" aria-labelledby="tp-gate-h">
        <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <h2 id="tp-gate-h">Only an Admin can apply a template</h2>
        <p>
          Templates add statuses, fields, projects and tasks for the whole
          workspace, so they are limited to Admins.{" "}
          {adminName ? `Ask ${adminName} or another Admin.` : "Ask an Admin."}
        </p>
        <Link className="btn btn-secondary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}
