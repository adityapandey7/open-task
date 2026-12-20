import type { Metadata } from "next";
import { AreaPage } from "../../_components/area-page";
import { ImportDenied } from "./import-denied";
import { ImportLoading } from "./loading-import";
import { ImportUpload } from "./import-upload";

export const metadata: Metadata = {
  title: "Import tasks - Open Task",
};

export default function ImportPage() {
  return (
    <AreaPage
      area="import"
      fallback={<ImportLoading />}
      denied={<ImportDenied />}
    >
      {(viewer) => <ImportUpload screen={viewer.actor.membershipId} />}
    </AreaPage>
  );
}
