import type { Metadata } from "next";
import { AreaPage } from "../../../_components/area-page";
import { ImportDenied } from "../import-denied";
import { ImportSheets } from "./import-sheets";
import SheetsLoading from "./loading";

export const metadata: Metadata = {
  title: "Import from Google Sheets - Open Task",
};

export default function SheetsPage() {
  return (
    <AreaPage
      area="import"
      fallback={<SheetsLoading />}
      denied={<ImportDenied />}
    >
      {(viewer) => (
        <ImportSheets
          screen={viewer.actor.membershipId}
          admin={viewer.actor.role === "ADMIN"}
        />
      )}
    </AreaPage>
  );
}
