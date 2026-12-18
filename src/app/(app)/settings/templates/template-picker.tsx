"use client";

// Start from a template (E09 S71 mockup). Shown after workspace creation as
// "Setup, step 2 of 2" and reachable later from Settings. Nothing is chosen for
// the Admin; the preview shows exactly what applying adds. The server decides
// (template.apply, the caps); the checks here are for quick feedback. A failed
// apply keeps the typed client name.
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Busy } from "@/app/_components/ui";
import { MAX_FIELDS, TYPE_LABELS } from "@/lib/custom-fields";
import { CATEGORY_LABELS, MAX_STATUSES } from "@/lib/status";
import { needsClient, type TemplateDefinition } from "@/lib/templates";
import {
  CLIENT_NAME_HINT,
  CLIENT_NAME_PLACEHOLDER,
  clientNameProblem,
  countsText,
  includesFields,
  resultLines,
  statusPlan,
} from "@/lib/templates/setup";
import type { ApplyOutcome } from "@/server/work/templates";
import { useAction } from "../../people/use-action";
import { applyPickedTemplate } from "./actions";

type Applied = Extract<ApplyOutcome, { status: "ok" }>;

type Failure =
  | { kind: "failed" }
  | { kind: "denied" }
  | { kind: "limit"; what: "statuses" | "fields" };

const Warn = () => (
  <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
  </svg>
);

const Info = () => (
  <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </svg>
);

export function TemplatePicker({
  viewer,
  workspaceName,
  templates,
  existing,
  hasData,
  advanced,
  setup,
}: {
  viewer: string;
  workspaceName: string;
  templates: readonly TemplateDefinition[];
  existing: { statuses: string[]; fields: number };
  hasData: boolean;
  advanced: boolean;
  /** Arrived straight from creating the workspace, which has nothing yet. */
  setup: boolean;
}) {
  const { busy, run } = useAction();
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<{ message: string } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLDivElement>(null);
  const group = useId();
  const nameId = useId();

  // What the page was when it opened: applying refreshes the page, after which
  // the workspace holds data, but the result still belongs to the setup step.
  const [opened] = useState({ stepper: setup && !hasData, merged: hasData });
  const stepper = opened.stepper;
  const template = templates.find((one) => one.id === picked) ?? null;
  const asksName = template !== null && needsClient(template);

  useEffect(() => {
    if (problem) field.current?.focus();
  }, [problem]);
  useEffect(() => {
    if (applied) done.current?.focus();
  }, [applied]);

  function apply() {
    if (busy || !template) return;
    if (asksName) {
      const message = clientNameProblem(name);
      if (message) {
        setProblem({ message });
        return;
      }
    }
    setProblem(null);
    setFailure(null);
    void run(
      () => applyPickedTemplate(viewer, template.id, name),
      (result) => {
        if (result.status === "ok") setApplied(result);
        else if (result.status === "denied") setFailure({ kind: "denied" });
        else if (result.status === "limit") {
          setFailure({ kind: "limit", what: result.what });
        } else if (result.status === "invalid") {
          setProblem({ message: result.error });
        } else setFailure({ kind: "failed" });
      },
      () => setFailure({ kind: "failed" }),
    );
  }

  const skipHref = stepper ? "/home" : "/settings";
  const skipLabel = stepper ? "Skip for now" : "Back to Settings";
  const skip = (
    <Link
      className="btn btn-secondary"
      href={skipHref}
      aria-disabled={busy || undefined}
      onClick={(event) => busy && event.preventDefault()}
    >
      {skipLabel}
    </Link>
  );

  if (applied) {
    return (
      <Done
        applied={applied}
        stepper={stepper}
        merged={opened.merged}
        shell={done}
      />
    );
  }

  const denied = failure?.kind === "denied";
  return (
    <div className="tp" aria-busy={busy || undefined}>
      {stepper && <p className="tp-step">Setup, step 2 of 2</p>}
      <div className="phead">
        <div>
          <h1>Start from a template</h1>
          <p>
            {stepper
              ? "Pick a ready-made setup for your first client, or skip and build your own. You can come back from Settings, Templates."
              : "Add a ready-made setup to this workspace. It only adds what is missing and never changes or removes what you have."}
          </p>
        </div>
      </div>

      {opened.merged && !denied && (
        <div className="alert alert-info">
          <Info />
          <div>
            <p>
              <strong>This workspace already has data.</strong> Applying only
              adds what is missing and never changes or removes what you have.
            </p>
          </div>
        </div>
      )}

      {denied && (
        <div className="alert alert-danger" role="alert">
          <Warn />
          <div>
            <p>
              <strong>You no longer have permission to apply templates.</strong>
            </p>
            <p>Nothing was created. Ask an Admin to apply it.</p>
            <div className="tp-acts">
              <Link className="btn btn-secondary btn-small" href="/home">
                Back to My Work
              </Link>
            </div>
          </div>
        </div>
      )}

      {templates.length === 0 ? (
        <div className="tp-none">
          <h2>No templates are available yet</h2>
          <p>
            Ready-made setups will appear here when they are ready. Until then,
            add your clients and projects yourself.
          </p>
          <div className="tp-foot">{skip}</div>
        </div>
      ) : (
        <>
          <fieldset disabled={busy || denied}>
            <legend id={group}>Choose a template</legend>
            <div className="tp-picks" role="radiogroup" aria-labelledby={group}>
              {templates.map((one) => (
                <label
                  key={one.id}
                  className={[
                    "tp-pick",
                    one.id === picked ? "on" : "",
                    busy || denied ? "off" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  aria-disabled={busy || denied || undefined}
                >
                  <input
                    type="radio"
                    name="template"
                    value={one.id}
                    checked={one.id === picked}
                    onChange={() => {
                      setPicked(one.id);
                      setProblem(null);
                      setFailure(null);
                    }}
                  />
                  <span className="tp-t">
                    <span className="tp-r" aria-hidden="true" />
                    {one.name}
                  </span>
                  {one.description && <p>{one.description}</p>}
                  <p className="tp-cnts">{countsText(one)}</p>
                  {includesFields(one) && (
                    <span className="tp-tag">Includes custom fields</span>
                  )}
                </label>
              ))}
            </div>
          </fieldset>

          {failure?.kind === "failed" && (
            <div className="alert alert-danger" role="alert">
              <Warn />
              <div>
                <p>
                  <strong>We could not apply the template.</strong>
                </p>
                <p>Nothing was created. Check your connection and try again.</p>
                <div className="tp-acts">
                  <button
                    className="btn btn-secondary btn-small"
                    type="button"
                    onClick={apply}
                  >
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}

          {failure?.kind === "limit" && template && (
            <div className="alert alert-danger" role="alert">
              <Warn />
              <div>
                <p>
                  <strong>The template was not applied.</strong>
                </p>
                <p>
                  <LimitText
                    template={template}
                    what={failure.what}
                    workspaceName={workspaceName}
                    existing={existing}
                  />
                </p>
                <div className="tp-acts">
                  <Link
                    className="btn btn-secondary btn-small"
                    href={
                      failure.what === "statuses"
                        ? "/settings/statuses"
                        : "/settings/custom-fields"
                    }
                  >
                    {failure.what === "statuses"
                      ? "Open Task statuses"
                      : "Open Custom fields"}
                  </Link>
                  {skip}
                </div>
              </div>
            </div>
          )}

          {!denied && !template && (
            <div className="tp-none">
              <h2>No template chosen yet</h2>
              <p>Select one to see exactly what it adds before anything is created.</p>
            </div>
          )}

          {!denied && template && (
            <>
              <Preview
                template={template}
                workspaceName={workspaceName}
                existing={existing.statuses}
                client={name}
              />
              {includesFields(template) && !advanced && (
                <div className="alert alert-warning">
                  <Info />
                  <div>
                    <p>
                      <strong>This template turns on Advanced mode.</strong> It
                      adds custom fields, which only exist in Advanced mode. You
                      will be told when it is done, and you can switch back in
                      Settings, Workspace mode. Your data is kept.
                    </p>
                  </div>
                </div>
              )}
              {asksName && (
                <div className="field">
                  <label htmlFor={nameId}>Client name</label>
                  <input
                    ref={field}
                    id={nameId}
                    type="text"
                    autoComplete="off"
                    value={name}
                    disabled={busy}
                    placeholder={CLIENT_NAME_PLACEHOLDER}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={`${nameId}-note`}
                    onChange={(event) => {
                      setName(event.target.value);
                      setProblem(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        apply();
                      }
                    }}
                  />
                  {problem ? (
                    <p className="tp-err" id={`${nameId}-note`}>
                      <Warn />
                      {problem.message}
                    </p>
                  ) : (
                    <p className="tp-hint" id={`${nameId}-note`}>
                      {CLIENT_NAME_HINT(template.projects.length)}
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {!denied && (
            <div className="tp-foot">
              <button
                className={busy ? "btn btn-primary tp-busy" : "btn btn-primary"}
                type="button"
                aria-disabled={!template || busy || undefined}
                aria-busy={busy || undefined}
                onClick={() => template && apply()}
              >
                {busy ? (
                  <Busy>Applying...</Busy>
                ) : template ? (
                  `Apply ${template.name} template`
                ) : (
                  "Apply template"
                )}
              </button>
              {skip}
            </div>
          )}
          {busy && (
            <p className="tp-hint" role="status">
              Creating statuses, projects, fields and starter tasks...
            </p>
          )}
        </>
      )}
    </div>
  );
}

function LimitText({
  template,
  what,
  workspaceName,
  existing,
}: {
  template: TemplateDefinition;
  what: "statuses" | "fields";
  workspaceName: string;
  existing: { statuses: string[]; fields: number };
}) {
  if (what === "statuses") {
    const plan = statusPlan(template, existing.statuses);
    return (
      <>
        {template.name} adds {plan.adds} {plan.adds === 1 ? "status" : "statuses"},
        and {workspaceName} has {existing.statuses.length} of {MAX_STATUSES}.
        Nothing was changed. Archive statuses you no longer use in Task
        statuses, then apply again.
      </>
    );
  }
  return (
    <>
      {template.name} adds {template.fields.length}{" "}
      {template.fields.length === 1 ? "field" : "fields"}, and {workspaceName}{" "}
      has {existing.fields} of {MAX_FIELDS}. Nothing was changed. Archive fields
      you no longer use in Custom fields, then apply again.
    </>
  );
}

function Preview({
  template,
  workspaceName,
  existing,
  client,
}: {
  template: TemplateDefinition;
  workspaceName: string;
  existing: string[];
  client: string;
}) {
  const plan = statusPlan(template, existing);
  const heading = useId();
  const sops = template.tasks.filter((task) => task.checklist.length > 0);
  return (
    <section className="tp-pv" aria-labelledby={heading}>
      <h2 id={heading}>{template.name}: what you get</h2>
      <p className="tp-sub">
        {countsText(template)}. Everything is added to {workspaceName}; nothing
        you already have is changed or removed.
      </p>
      <div className="tp-grid">
        <div className="tp-sec">
          <h3>
            Statuses <span className="tp-ct">{plan.text}</span>
          </h3>
          <ul className="tp-list">
            {template.statuses.map((status) => (
              <li key={status.name}>
                <strong>{status.name}</strong>
                <span className="tp-cat">{CATEGORY_LABELS[status.category]}</span>
              </li>
            ))}
          </ul>
        </div>
        {template.projects.length > 0 && (
          <div className="tp-sec">
            <h3>
              Projects <span className="tp-ct">under your client</span>
            </h3>
            <ul className="tp-list">
              {template.projects.map((project) => (
                <li key={project}>
                  <strong>{project}</strong>
                  <span className="tp-mut">{client.trim() || "Your client"}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {template.fields.length > 0 && (
          <div className="tp-sec wide">
            <h3>
              Custom fields <span className="tp-ct">adds {template.fields.length}</span>
            </h3>
            <ul className="tp-list">
              {template.fields.map((one) => (
                <li key={one.name}>
                  <strong>{one.name}</strong>
                  <span className="tp-type">{TYPE_LABELS[one.type]}</span>
                  {one.options && (
                    <span className="tp-opts">Options: {one.options.join(", ")}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {sops.length > 0 && (
          <div className="tp-sec wide">
            <h3>
              SOP checklists{" "}
              <span className="tp-ct">
                on {sops.length} starter {sops.length === 1 ? "task" : "tasks"}
              </span>
            </h3>
            <div className="tp-sops">
              {sops.map((task) => (
                <div className="tp-sop" key={task.title}>
                  <h4>{task.title}</h4>
                  <p>Starter task. Internal, first status, owned by you, no due date.</p>
                  <ol>
                    {task.checklist.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function Done({
  applied,
  stepper,
  merged,
  shell,
}: {
  applied: Applied;
  stepper: boolean;
  merged: boolean;
  shell: React.RefObject<HTMLDivElement | null>;
}) {
  const made = resultLines(applied.names.created);
  const kept = resultLines(applied.names.kept);
  const clientName = applied.client?.name ?? null;
  const lines = [
    ...(applied.client?.created ? [{ label: "Client", text: applied.client.name }] : []),
    ...made,
  ];
  const keptLines = [
    ...(applied.client && !applied.client.created
      ? [{ label: "Client", text: applied.client.name }]
      : []),
    ...kept,
  ];
  const merge = merged || keptLines.length > 0;
  const template = applied.templateId;
  return (
    <div className="tp">
      {stepper && <p className="tp-step">Setup complete</p>}
      <div className="phead">
        <div>
          <h1>
            {stepper && clientName ? `${clientName} is ready` : "Start from a template"}
          </h1>
        </div>
      </div>
      {merged && (
        <div className="alert alert-info">
          <Info />
          <div>
            <p>
              <strong>This workspace already has data.</strong> Applying only
              adds what is missing and never changes or removes what you have.
            </p>
          </div>
        </div>
      )}
      <div className="tp-card" role="status" ref={shell} tabIndex={-1} data-template={template}>
        <h2>{applied.templateName} template applied</h2>
        <p className="tp-sub">
          {applied.already
            ? "Nothing new was added: this workspace already had everything in this template."
            : merge
              ? "Existing items were kept as they are. Only what was missing was added."
              : "Your first project is ready. Nothing else to set up."}
        </p>
        <div className="tp-res">
          <div>
            <h3>Created</h3>
            <ul>
              {lines.length === 0 ? (
                <li className="tp-kept">Nothing was added.</li>
              ) : (
                lines.map((line) => (
                  <li key={line.label}>
                    {line.label}: {line.text}
                  </li>
                ))
              )}
            </ul>
          </div>
          <div>
            <h3>Kept</h3>
            <ul className="tp-kept">
              {keptLines.length === 0 ? (
                <li>Nothing needed keeping. This workspace had none of these.</li>
              ) : (
                keptLines.map((line) => (
                  <li key={line.label}>
                    {line.label}: {line.text}
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </div>
      {applied.advancedModeTurnedOn && (
        <div className="alert alert-info" role="status">
          <Info />
          <div>
            <p>
              <strong>Advanced mode was turned on.</strong> This template
              includes {applied.created.fields} custom{" "}
              {applied.created.fields === 1 ? "field" : "fields"}, which only
              exist in Advanced mode. You can switch back in Settings, Workspace
              mode; your data is kept.
            </p>
            <div className="tp-acts">
              <Link className="btn btn-secondary btn-small" href="/settings/custom-fields">
                See custom fields
              </Link>
            </div>
          </div>
        </div>
      )}
      <div className="tp-foot">
        {applied.firstProject && applied.firstProject.id !== "" && (
          <Link className="btn btn-primary" href={`/projects/${applied.firstProject.id}`}>
            Open {applied.firstProject.name}
          </Link>
        )}
        <Link
          className={applied.firstProject ? "btn btn-secondary" : "btn btn-primary"}
          href="/home"
        >
          Go to My Work
        </Link>
      </div>
    </div>
  );
}
