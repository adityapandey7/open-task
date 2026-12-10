"use client";

// A client's page above its projects (S12 mockup).
import Link from "next/link";
import type { ClientSummary, ManagerChoice } from "@/server/work/clients";
import { NoticeBanner } from "../../_components/notice-banner";
import { ClientDialog } from "../client-dialog";
import { managersOf } from "../managers";
import { useDialog } from "../use-dialog";

export function ClientHeader({
  viewer,
  client,
  added,
  choices,
}: {
  viewer: string;
  client: ClientSummary;
  added: string;
  /** Null for anyone who may not edit clients. */
  choices: ManagerChoice[] | null;
}) {
  const { notice, open, show, onNotice, onClose } = useDialog<"edit">();
  return (
    <>
      <NoticeBanner notice={notice} />
      <p className="crumb">
        <Link href="/clients">Clients</Link>
      </p>
      <div className="phead">
        <div>
          <h1>{client.name}</h1>
        </div>
        {choices && (
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => show("edit")}
          >
            Edit client
          </button>
        )}
      </div>
      <dl className="facts">
        <div>
          <dt>Managers</dt>
          <dd>{managersOf(client)}</dd>
        </div>
        <div>
          <dt>Added</dt>
          <dd>{added}</dd>
        </div>
      </dl>
      {choices && open && (
        <ClientDialog
          viewer={viewer}
          client={client}
          choices={choices}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
    </>
  );
}
