import type { Metadata } from "next";
import { AreaPage } from "../../../_components/area-page";
import { RuleFormPage } from "../../form-page";
import { RulesLoading } from "../../rules-states";

export const metadata: Metadata = {
  title: "Edit rule - Open Task",
};

type Params = Promise<{ id: string }>;

export default function EditRulePage({ params }: { params: Params }) {
  return (
    <AreaPage area="recurring" fallback={<RulesLoading />}>
      {async (viewer) => (
        <RuleFormPage viewer={viewer} ask={{ rule: (await params).id }} />
      )}
    </AreaPage>
  );
}
