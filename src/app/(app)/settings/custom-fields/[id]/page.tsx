import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { getCustomField } from "@/server/work/custom-fields";
import { AreaPage } from "../../../_components/area-page";
import { RecordNotFound } from "../../../_components/states";
import { FieldForm } from "../field-form";
import { FieldsDenied, FormLoading, SimpleGate } from "../gates";
import { FIELDS_HREF } from "../parts";

export const metadata: Metadata = {
  title: "Edit custom field - Open Task",
};

export default function EditCustomFieldPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <AreaPage
      area="settings"
      fallback={<FormLoading title="Edit field" />}
      denied={<FieldsDenied />}
    >
      {(viewer) => <EditField viewer={viewer} params={params} />}
    </AreaPage>
  );
}

async function EditField({
  viewer: { actor, workspaceName },
  params,
}: {
  viewer: Viewer;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const page = await getCustomField(actor, id);
  if (page.status === "denied") return <FieldsDenied />;
  if (page.status === "simple") {
    return <SimpleGate workspaceName={workspaceName} kept={page.kept} />;
  }
  if (page.status === "missing") {
    return <RecordNotFound href={FIELDS_HREF} label="Custom fields" />;
  }
  const { field } = page;
  return (
    // A form of its own for every visit (see New field).
    <FieldForm
      key={randomUUID()}
      viewer={actor.membershipId}
      field={{
        id: field.id,
        name: field.name,
        type: field.type,
        tasks: field.tasks,
        options: field.options,
      }}
    />
  );
}
