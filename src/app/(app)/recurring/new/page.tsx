import type { Metadata } from "next";
import { AreaPage } from "../../_components/area-page";
import { RuleFormPage } from "../form-page";
import { RulesLoading } from "../rules-states";

export const metadata: Metadata = {
  title: "New rule - Open Task",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default function NewRulePage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaPage area="recurring" fallback={<RulesLoading />}>
      {async (viewer) => {
        const raw = await searchParams;
        return (
          <RuleFormPage
            viewer={viewer}
            ask={{ task: first(raw.task), similar: first(raw.similar) }}
          />
        );
      }}
    </AreaPage>
  );
}
