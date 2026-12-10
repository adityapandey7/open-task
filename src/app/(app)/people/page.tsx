import type { Metadata } from "next";
import { Suspense } from "react";
import { listTeam } from "@/server/auth/team";
import type { Viewer } from "@/server/auth/viewer";
import { AreaPage } from "../_components/area-page";
import { Denied, PermissionLost } from "../_components/states";
import { PeopleLoading } from "./loading-people";
import { PeopleView } from "./people-view";
import { toRows } from "./rows";

export const metadata: Metadata = {
  title: "People - Open Task",
};

type Props = { searchParams: Promise<{ notice?: string | string[] }> };

export default function PeoplePage({ searchParams }: Props) {
  return (
    <AreaPage
      area="people"
      fallback={<PeopleLoading />}
      denied={
        <Suspense>
          <Refused searchParams={searchParams} />
        </Suspense>
      }
    >
      {(viewer) => <People viewer={viewer} />}
    </AreaPage>
  );
}

// `notice` only picks between two fixed messages.
async function Refused({ searchParams }: Props) {
  const { notice } = await searchParams;
  return notice === "forbidden" ? <PermissionLost /> : <Denied />;
}

async function People({ viewer: { actor } }: { viewer: Viewer }) {
  const team = await listTeam(actor);
  if (!team) return <Denied />;
  return (
    <PeopleView viewer={actor.membershipId} {...toRows(team, new Date())}>
      <div>
        <h1>People</h1>
        <p>Your team and guests, and what each can do.</p>
      </div>
    </PeopleView>
  );
}
