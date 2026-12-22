// The shared body of "New rule" and "Edit rule": it asks the server for the
// form's choices and draws the form, or says why not (E08 S66 mockups 2, 10, 16).
import Link from "next/link";
import { InfoIcon } from "../_components/state-icons";
import { notFound, redirect } from "next/navigation";
import type { Viewer } from "@/server/auth/viewer";
import { getRuleForm } from "@/server/work/rule-pages";
import { RuleForm } from "./rule-form";

export async function RuleFormPage({
  viewer: { actor },
  ask,
}: {
  viewer: Viewer;
  ask: { rule?: unknown; task?: unknown; similar?: unknown };
}) {
  const form = await getRuleForm(actor, ask, new Date());
  if (!form) notFound();
  if (form.status === "stopped") redirect(`/recurring/${form.id}`);
  if (form.status === "denied") {
    return (
      <div className="rc">
        <div className="phead">
          <div>
            <h1>{ask.rule ? "Edit rule" : "New rule"}</h1>
          </div>
        </div>
        <div className="rc-alert info">
          <InfoIcon />
          <div>
            <p>
              <strong>You can&apos;t {ask.rule ? "change this rule" : "set up a rule"}.</strong>{" "}
              Only an Admin or the client&apos;s Manager can.
              {form.ask && ` Ask ${form.ask}.`}
            </p>
            <Link
              className="btn btn-secondary btn-small"
              href={typeof ask.rule === "string" ? `/recurring/${ask.rule}` : "/recurring"}
            >
              {ask.rule ? "Back to the rule" : "Back"}
            </Link>
          </div>
        </div>
      </div>
    );
  }
  const edit = form.mode === "edit";
  const backHref = edit
    ? `/recurring/${form.ruleId}`
    : form.from?.kind === "task"
      ? `/tasks/${form.from.key}`
      : "/recurring";
  const clientName = form.clients.find((one) => one.id === form.initial.clientId)?.name ?? null;
  return (
    <div className="rc">
      <nav className="rc-crumbs" aria-label="Breadcrumb">
        <Link href="/recurring">Recurring</Link>
        <span aria-hidden="true"> / </span>
        {edit && form.number ? (
          <>
            <Link href={backHref}>{form.number}</Link>
            <span aria-hidden="true"> / </span>
            <span>Edit</span>
          </>
        ) : (
          <span>New rule</span>
        )}
      </nav>
      <div className="phead">
        <div>
          <h1>{edit ? "Edit rule" : "New rule"}</h1>
          <p>
            {edit
              ? `${form.number} ${form.initial.title}`
              : form.from?.kind === "task"
                ? `Filled in from ${form.from.key}. That task stays one-time; the rule creates new ones.`
                : form.from?.kind === "similar"
                  ? `Filled in from ${form.from.number}. Pick a new start date.`
                  : "Create tasks on a schedule, with the same owner and checklist."}
          </p>
        </div>
      </div>
      <RuleForm
        key={`${form.mode}-${form.ruleId ?? ""}-${form.from?.kind ?? ""}`}
        screen={actor.membershipId}
        mode={form.mode}
        ruleId={form.ruleId}
        initial={form.initial}
        clients={form.clients}
        owners={form.owners}
        today={form.today}
        clientLocked={form.clientLocked}
        startLocked={form.startLocked}
        previewFrom={form.previewFrom}
        weekdaysKept={form.weekdaysKept}
        backHref={backHref}
        clientName={clientName}
      />
    </div>
  );
}
