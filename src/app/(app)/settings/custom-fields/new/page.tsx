import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { MAX_FIELDS } from "@/lib/custom-fields";
import type { Viewer } from "@/server/auth/viewer";
import { getCustomFields } from "@/server/work/custom-fields";
import { AreaPage } from "../../../_components/area-page";
import { FieldForm } from "../field-form";
import { FieldsDenied, FormLoading, SimpleGate } from "../gates";
import { Crumbs, FIELDS_HREF, Ico } from "../parts";

export const metadata: Metadata = {
  title: "New custom field - Open Task",
};

export default function NewCustomFieldPage() {
  return (
    <AreaPage
      area="settings"
      fallback={<FormLoading title="New field" />}
      denied={<FieldsDenied />}
    >
      {(viewer) => <NewField viewer={viewer} />}
    </AreaPage>
  );
}

async function NewField({
  viewer: { actor, workspaceName },
}: {
  viewer: Viewer;
}) {
  const page = await getCustomFields(actor);
  if (page.status === "denied") return <FieldsDenied />;
  if (page.status === "simple") {
    return <SimpleGate workspaceName={workspaceName} kept={page.kept} />;
  }
  if (page.active.length >= MAX_FIELDS) {
    return (
      <div className="cf">
        <Crumbs here="New field" />
        <div className="phead cf-phead">
          <div>
            <h1>New custom field</h1>
          </div>
        </div>
        <div className="alert alert-warning cf-alert">
          <Ico name="info" />
          <div>
            <p>
              <strong>You have reached the limit of {MAX_FIELDS} custom fields.</strong>
            </p>
            <p>
              Archive a field you no longer use to make room. Archived fields
              keep their values and can be restored.
            </p>
            <Link className="btn btn-secondary btn-small" href={FIELDS_HREF}>
              Open the field list
            </Link>
          </div>
        </div>
      </div>
    );
  }
  // The router keeps a visited form (and what was typed in it) alive. Every
  // visit gets a form of its own, so a second New field starts empty and with a
  // one-time key of its own.
  return <FieldForm key={randomUUID()} viewer={actor.membershipId} />;
}
