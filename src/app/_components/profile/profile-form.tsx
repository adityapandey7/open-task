"use client";

// The phone number and WhatsApp choice, one Save for both (S40 mockup). The
// server decides everything shown as saved: the consent times are set there.
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useAction } from "@/app/(app)/people/use-action";
import { TaskIcon } from "@/app/(app)/tasks/task-icon";
import { Busy } from "@/app/_components/ui";
import { saveProfile } from "./actions";
import type { ProfileView } from "./view";
import { useWhatsAppState } from "./whatsapp-state";

type Banner = "saved-on" | "saved-off" | "saved-none" | "failed" | null;

function Consent({
  id,
  company,
  workspace,
}: {
  id: string;
  /** Set for the portal: the company whose client the person is. */
  company: { workspace: string; name: string } | null;
  /** The workspace that sends to staff (staff only). */
  workspace: string;
}) {
  const stop = (
    <p>
      <strong>To stop:</strong> turn this off and select Save. Messages stop
      straight away
      {company ? "" : " and replies are no longer read"}. We keep the date and
      time you agreed and the date and time you stopped.
    </p>
  );
  if (company) {
    return (
      <div className="pfconsent" id={id}>
        <h3>What you agree to</h3>
        <p>
          If you turn this on, {company.workspace} will send WhatsApp messages to
          this number, and only these:
        </p>
        <ul>
          <li>
            When {company.workspace} asks you to approve something, one message
            with a link to open it and decide.
          </li>
          <li>One reminder if that approval is still waiting after 2 days.</li>
        </ul>
        <p>
          Nothing else is sent on WhatsApp: no marketing and no chat. Every
          message is about work you were asked to approve. Your number is not
          shown to other people at {company.name}. You still get the same
          requests by email.
        </p>
        {stop}
      </div>
    );
  }
  return (
    <div className="pfconsent" id={id}>
      <h3>What you agree to</h3>
      <p>
        If you turn this on, {workspace} will send WhatsApp messages to this
        number, and only these:
      </p>
      <ul>
        <li>
          <strong>Right away</strong>, when someone assigns you a task, mentions
          you in a comment, or a client approves or asks for changes on a task
          you own. You choose which of these under Notifications. Nothing is
          ticked for WhatsApp until you tick it.
        </li>
        <li>
          <strong>Once a day at 8:00 am India time</strong>, a short summary with
          the number of tasks due today, overdue or waiting on you, if you tick
          WhatsApp for the daily digest. Nothing is sent on a day with nothing
          to report.
        </li>
        <li>
          <strong>Overdue alerts:</strong> once when a task you own is overdue,
          and once when a task for a client you manage has been overdue for 2
          days.
        </li>
        <li>
          <strong>Due-date reminders:</strong> one message for each open task you
          own, on the morning it is due (and the morning before, if you choose
          that), if you tick WhatsApp for Due-date reminders. At most 5 a
          morning. Each message names the task and its ID and carries no
          comments or files.
        </li>
      </ul>
      <p>
        Nothing else is sent on WhatsApp: no marketing. Messages name the task
        and the client but never include comments or files, and the link needs
        you to sign in. You still get everything by email and in the app, as you
        choose under Notifications.
      </p>
      <p>
        <strong>Replies from this number are read.</strong> If you reply to a
        reminder, or send a task ID such as T-322, we read it only to do one of
        three things on a task you own or may edit: report it done (a person
        confirms it in the app, it does not close), move the due date later when
        you write &quot;Need 2 more days&quot;, or add your words as an Internal
        comment. We reply only if we cannot tell which task you mean.
      </p>
      <p>
        <strong>
          Photos and files you send as a reply are added to that task
        </strong>{" "}
        as an Internal version, up to 25 MB and the allowed file types.
        Colleagues who can see the task can open them. They are not shared with
        the client unless someone chooses to. A photo we cannot match to a task
        is not kept.
      </p>
      <p>
        Messages from other numbers are ignored and not stored. Your number is
        not shown to other people, and Admins cannot change it. Colleagues who
        can see a task can read an Internal comment made from WhatsApp.
      </p>
      <p>
        Only you can set your number and this choice. Admins and Managers cannot
        change them for you.
      </p>
      {stop}
    </div>
  );
}

function Status({ view }: { view: ProfileView }) {
  if (view.on) {
    return (
      <p className="pfstatus on">
        <strong>WhatsApp is on</strong> since {view.onAt}.
      </p>
    );
  }
  if (view.offAt) {
    return (
      <p className="pfstatus">
        <strong>WhatsApp is off.</strong> You turned it off on {view.offAt}. No
        WhatsApp messages are sent to you.
      </p>
    );
  }
  if (view.phone) {
    return (
      <p className="pfstatus">
        <strong>WhatsApp is off.</strong> We have your number but will not send
        WhatsApp messages to it unless you turn them on in the box above.
      </p>
    );
  }
  return null;
}

export function ProfileForm({
  screen,
  initial,
  company,
  workspace,
}: {
  /** The membership the page was rendered for. */
  screen: string;
  initial: ProfileView;
  company: { workspace: string; name: string } | null;
  /** The workspace's name, for the staff wording. */
  workspace: string;
}) {
  const id = useId();
  const { busy, run } = useAction();
  const whatsappState = useWhatsAppState();
  const router = useRouter();
  const [seen, setSeen] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [whatsapp, setWhatsapp] = useState(initial.on);
  // The Privacy switch below saves the same choice and refreshes the page.
  // A refresh after this form's own save carries what it already shows, and must
  // not undo what the person has typed since: only a real difference is taken.
  if (seen !== initial) {
    setSeen(initial);
    if (
      initial.phone !== saved.phone ||
      initial.on !== saved.on ||
      initial.onAt !== saved.onAt ||
      initial.offAt !== saved.offAt
    ) {
      setSaved(initial);
      setPhone(initial.phone ?? "");
      setWhatsapp(initial.on);
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [bannerNumber, setBannerNumber] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (error) field.current?.focus();
  }, [error]);

  function edited() {
    // The banner stays until the next edit.
    setBanner(null);
    setError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    setError(null);
    void run(
      () => saveProfile(screen, phone, whatsapp),
      (result) => {
        if (result.status === "invalid" || result.status === "needphone") {
          return setError(result.error);
        }
        const { view } = result;
        setSaved(view);
        whatsappState?.set({ phone: view.phone, on: view.on });
        setPhone(view.phone ?? "");
        setWhatsapp(view.on);
        setBannerNumber(view.phone);
        setBanner(view.on ? "saved-on" : view.phone ? "saved-off" : "saved-none");
        // The Privacy section shows the same choice and its consent times.
        router.refresh();
      },
      () => setBanner("failed"),
    );
  }

  const errorId = `${id}-e`;
  return (
    <form
      className="pfpanel"
      id="phone-whatsapp"
      aria-labelledby={`${id}-t`}
      aria-busy={busy || undefined}
      noValidate
      onSubmit={submit}
    >
      <div className="pfhead">
        <h2 id={`${id}-t`}>Phone and WhatsApp</h2>
        <span className={saved.on ? "pill active" : "pill"}>
          {saved.on ? "WhatsApp on" : "WhatsApp off"}
        </span>
      </div>
      {banner === "failed" && (
        <div className="alert alert-danger withicon" role="alert">
          <TaskIcon name="warn" />
          <div>
            <strong>We could not save your changes.</strong> Nothing was changed.
            What you typed is still here; select Save to try again.
          </div>
        </div>
      )}
      {banner === "saved-on" && (
        <div className="alert alert-info withicon" role="status">
          <TaskIcon name="info" />
          <div>
            <strong>Saved.</strong> WhatsApp messages are on for {bannerNumber}
            {company ? "." : ", and your replies can update your tasks."}
          </div>
        </div>
      )}
      {!company && saved.on && saved.needsReview && banner === null && (
        <div className="alert alert-warning withicon" role="status" id={`${id}-review`}>
          <TaskIcon name="warn" />
          <div>
            <strong>Replies are now read.</strong> What you agree to has changed:
            your replies to reminders can update tasks. Until you review the text
            below and select Save, your replies are ignored. Reminders and alerts
            are not affected.
          </div>
        </div>
      )}
      {banner === "saved-off" && (
        <div className="alert alert-info withicon" role="status">
          <TaskIcon name="info" />
          <div>
            <strong>Saved.</strong> WhatsApp is off. We will not send WhatsApp
            messages to {bannerNumber}.
          </div>
        </div>
      )}
      {banner === "saved-none" && (
        <div className="alert alert-info withicon" role="status">
          <TaskIcon name="info" />
          <div>
            <strong>Saved.</strong> No phone number is stored, and WhatsApp is off.
          </div>
        </div>
      )}
      <div className="pffield">
        <label htmlFor={`${id}-p`}>Mobile phone number</label>
        <input
          ref={field}
          id={`${id}-p`}
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="98765 43210"
          value={phone}
          readOnly={busy}
          aria-busy={busy || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-h ${errorId}` : `${id}-h`}
          onChange={(event) => {
            edited();
            setPhone(event.target.value);
          }}
        />
        <p className="pfhint" id={`${id}-h`}>
          India: 10 digits, we add +91. Other countries: start with + and the
          country code. To remove your number, clear this box and save; that
          also turns WhatsApp off.
        </p>
        {error && (
          <p className="pferror" id={errorId} role="alert">
            {error}
          </p>
        )}
      </div>
      <label
        className={`pfchoice${whatsapp ? " on" : ""}${busy ? " busy" : ""}`}
        htmlFor={`${id}-c`}
      >
        <input
          id={`${id}-c`}
          name="whatsapp"
          type="checkbox"
          checked={whatsapp}
          disabled={busy}
          aria-describedby={`${id}-k`}
          onChange={(event) => {
            edited();
            setWhatsapp(event.target.checked);
          }}
        />
        <span>
          <strong>Send me WhatsApp messages on this number</strong>
          <small>Optional. Off unless you turn it on.</small>
        </span>
      </label>
      <Status view={saved} />
      <Consent id={`${id}-k`} company={company} workspace={workspace} />
      <div className="pffoot">
        {busy ? (
          <button
            className="btn btn-primary"
            type="submit"
            disabled
            aria-disabled="true"
          >
            <Busy>Saving...</Busy>
          </button>
        ) : (
          <button className="btn btn-primary" type="submit">
            Save
          </button>
        )}
      </div>
    </form>
  );
}
