"use client";

// The Clients list (S12 mockup).
import Link from "next/link";
import type { ClientSummary, ManagerChoice } from "@/server/work/clients";
import { NoticeBanner } from "../_components/notice-banner";
import { ClientDialog } from "./client-dialog";
import { managersOf } from "./managers";
import { useDialog } from "./use-dialog";

export function ClientsView({
  viewer,
  clients,
  choices,
  subtitle,
  empty,
}: {
  viewer: string;
  clients: ClientSummary[];
  /** Null for anyone who may not create or edit clients. */
  choices: ManagerChoice[] | null;
  subtitle: string;
  empty: { title: string; text: string };
}) {
  const { notice, open, show, onNotice, onClose } = useDialog<{
    client?: ClientSummary;
  }>();
  const newClient = choices && (
    <button
      className="btn btn-primary"
      type="button"
      onClick={() => show({})}
    >
      New client
    </button>
  );

  return (
    <>
      <NoticeBanner notice={notice} />
      <div className="phead">
        <div>
          <h1>Clients</h1>
          {clients.length > 0 && <p>{subtitle}</p>}
        </div>
        {clients.length > 0 && newClient}
      </div>

      {clients.length === 0 ? (
        <div className="empty wide">
          <h2>{empty.title}</h2>
          <p>{empty.text}</p>
          {newClient}
        </div>
      ) : (
        <ul className="rows">
          {clients.map((client) => (
            <li className="row" key={client.id}>
              <div>
                <Link href={`/clients/${client.id}`}>{client.name}</Link>
              </div>
              <div className="meta">
                {client.managers.length > 0
                  ? `Managers: ${managersOf(client)}`
                  : managersOf(client)}
              </div>
              <div className="pact">
                {choices && (
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    aria-label={`Edit: ${client.name}`}
                    onClick={() => show({ client })}
                  >
                    Edit
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {choices && open && (
        <ClientDialog
          viewer={viewer}
          client={open.client}
          choices={choices}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
    </>
  );
}
