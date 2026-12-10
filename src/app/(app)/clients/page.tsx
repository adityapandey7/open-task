import type { Metadata } from "next";
import { AreaPage } from "../_components/area-page";
import { Denied } from "../_components/states";
import type { Viewer } from "@/server/auth/viewer";
import { listClients, listManagerChoices } from "@/server/work/clients";
import { ClientsView } from "./clients-view";
import { ClientsLoading } from "./loading-clients";

export const metadata: Metadata = {
  title: "Clients - Open Task",
};

export default function ClientsPage() {
  return (
    <AreaPage area="clients" fallback={<ClientsLoading />}>
      {(viewer) => <Clients viewer={viewer} />}
    </AreaPage>
  );
}

function wording(role: Viewer["actor"]["role"], count: number) {
  const clients = `${count} ${count === 1 ? "client" : "clients"}`;
  if (role === "ADMIN") {
    return {
      subtitle: `${clients}, A to Z.`,
      empty: {
        title: "No clients yet",
        text: "Add the companies you work for, then add their projects and tasks.",
      },
    };
  }
  if (role === "MANAGER") {
    return {
      subtitle: `${clients} assigned to you.`,
      empty: {
        title: "No clients assigned to you",
        text: "Ask a workspace Admin to assign you to a client.",
      },
    };
  }
  return {
    subtitle: "Clients you have tasks for.",
    empty: {
      title: "No clients to show",
      text: "A client appears here when you own a task for it.",
    },
  };
}

async function Clients({ viewer: { actor } }: { viewer: Viewer }) {
  const [clients, choices] = await Promise.all([
    listClients(actor),
    listManagerChoices(actor),
  ]);
  if (!clients) return <Denied />;
  return (
    <ClientsView
      viewer={actor.membershipId}
      clients={clients}
      choices={choices}
      {...wording(actor.role, clients.length)}
    />
  );
}
