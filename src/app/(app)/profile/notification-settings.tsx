"use client";

// Which events the person is told about, and where (S59 mockup): events by
// channels, one Save for all of it. The same table is one card per event on a
// phone. WhatsApp can be chosen only while it is turned on in the phone panel;
// this never turns it on, and ticks made before are kept.
import { Fragment, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useAction } from "@/app/(app)/people/use-action";
import { TaskIcon } from "@/app/(app)/tasks/task-icon";
import { Busy } from "@/app/_components/ui";
import { useWhatsAppState } from "@/app/_components/profile/whatsapp-state";
import {
  NOTIFICATION_CHANNELS,
  sameChoices,
  startingChoices,
  type Choices,
  type NotificationChannelKind,
  type PreferenceEvent,
} from "@/lib/notification-prefs";
import { saveNotificationChoices } from "./actions";

const CHANNEL_NAMES: Record<NotificationChannelKind, string> = {
  IN_APP: "In-app",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
};

interface EventRow {
  event: PreferenceEvent;
  name: string;
  hint: string;
  /** Only WhatsApp is offered (E10 S87): the other two cells say "Not offered". */
  whatsappOnly?: boolean;
  /** Drawn with the "New" badge. */
  isNew?: boolean;
}

const GROUPS: { title: string; sub?: string; rows: EventRow[] }[] = [
  {
    title: "Right away",
    sub: "sent as soon as it happens",
    rows: [
      {
        event: "ASSIGNED",
        name: "Assigned to me",
        hint: "Someone gives you a task, or moves one to you.",
      },
      {
        event: "MENTIONED",
        name: "Mentioned",
        hint: "Someone mentions you in a comment.",
      },
      {
        event: "APPROVAL_DECIDED",
        name: "Approval decision",
        hint: "A client approves a task of yours or asks for changes.",
      },
    ],
  },
  {
    title: "Once a day",
    rows: [
      {
        event: "DAILY_DIGEST",
        name: "Daily digest",
        hint: "At 8:00 am, India time: what is due today, what is overdue and what is waiting on you. Nothing is sent on a day with nothing to report.",
      },
    ],
  },
  {
    title: "Reminders",
    sub: "one WhatsApp message for each task, so a reply is about one task",
    rows: [
      {
        event: "DUE_REMINDER",
        name: "Due-date reminder",
        hint: "A WhatsApp message on the morning a task you own is due, with a way to reply to it. In-app and email already have the daily digest and the overdue alert.",
        whatsappOnly: true,
        isNew: true,
      },
    ],
  },
];

export function NotificationSettings({
  screen,
  initial,
}: {
  /** The membership the page was rendered for. */
  screen: string;
  initial: Choices;
}) {
  const whatsapp = useWhatsAppState()?.state ?? { phone: null, on: false };
  const { busy, run } = useAction();
  const [saved, setSaved] = useState(initial);
  const [choices, setChoices] = useState(initial);
  const [banner, setBanner] = useState<"saved" | "failed" | null>(null);
  const form = useRef<HTMLFormElement>(null);

  // The panel arrives after the page does, so a link to it has to be followed
  // again once it is here.
  useEffect(() => {
    if (window.location.hash === "#notifications") {
      form.current?.scrollIntoView();
    }
  }, []);

  const reaches = (of: Choices, event: PreferenceEvent) =>
    of[event].IN_APP || of[event].EMAIL || (whatsapp.on && of[event].WHATSAPP);
  const dirty = !sameChoices(saved, choices);
  const digestOn = reaches(saved, "DAILY_DIGEST");

  /** "Also the morning before" for the reminder (a setting stored like a choice). */
  function setEve(eve: boolean) {
    change({
      ...choices,
      DUE_REMINDER_EVE: { ...choices.DUE_REMINDER_EVE, WHATSAPP: eve },
    });
  }

  function change(next: Choices) {
    // The banner stays until the next edit.
    setBanner(null);
    setChoices(next);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    void run(
      () => saveNotificationChoices(screen, choices),
      (result) => {
        setSaved(result.choices);
        setChoices(result.choices);
        setBanner("saved");
      },
      () => setBanner("failed"),
    );
  }

  // Enter on a box would send the form: only Save does.
  function keyDown(event: KeyboardEvent) {
    const target = event.target as HTMLInputElement;
    if (event.key === "Enter" && target.type === "checkbox") {
      event.preventDefault();
    }
  }

  return (
    <form
      ref={form}
      className="pfpanel"
      id="notifications"
      aria-labelledby="nf-t"
      aria-busy={busy || undefined}
      noValidate
      onSubmit={submit}
      onKeyDown={keyDown}
    >
      <div className="pfhead">
        <h2 id="nf-t">Notifications</h2>
        <span className={busy || dirty || digestOn ? "pill active" : "pill"}>
          {busy
            ? "Saving"
            : dirty
              ? "Unsaved changes"
              : digestOn
                ? "Daily digest on"
                : "Daily digest off"}
        </span>
      </div>
      <p className="pfintro">
        Choose what you are told about and where. The bell in the header is the
        in-app list. Changes apply to messages from now on.
      </p>
      {banner === "saved" && (
        <div className="alert alert-info withicon" role="status">
          <TaskIcon name="info" />
          <div>
            <strong>Saved.</strong> Your notification choices are updated. They
            apply to messages from now on.
          </div>
        </div>
      )}
      {banner === "failed" && (
        <div className="alert alert-danger withicon" role="alert">
          <TaskIcon name="warn" />
          <div>
            <strong>We could not save your changes.</strong> Nothing was changed.
            What you chose is still here; select Save to try again.
          </div>
        </div>
      )}
      <p className={whatsapp.on ? "pfstatus on wanote" : "pfstatus wanote"} id="wa-why">
        {whatsapp.on ? (
          <>
            <strong>WhatsApp is on</strong> for {whatsapp.phone}. Choose below
            what goes there. You can stop all WhatsApp in{" "}
            <a href="#phone-whatsapp">Phone and WhatsApp</a>.
          </>
        ) : whatsapp.phone ? (
          <>
            <strong>WhatsApp is off.</strong> We have your number, but you have
            not turned WhatsApp on. Turn it on in{" "}
            <a href="#phone-whatsapp">Phone and WhatsApp</a> above to choose it
            here.
          </>
        ) : (
          <>
            <strong>WhatsApp is not available yet.</strong> Add your mobile
            number and turn on WhatsApp in{" "}
            <a href="#phone-whatsapp">Phone and WhatsApp</a> above, then come
            back here to choose it.
          </>
        )}
      </p>
      <table className={busy ? "nmatrix nbusy" : "nmatrix"}>
        <caption>Where to be told about each event</caption>
        <thead>
          <tr>
            <th scope="col">Event</th>
            <th scope="col">In-app</th>
            <th scope="col">Email</th>
            <th scope="col">
              WhatsApp
              {!whatsapp.on && <small>Not turned on</small>}
            </th>
          </tr>
        </thead>
        <tbody>
          {GROUPS.map((group) => (
            <Fragment key={group.title}>
              <tr className="grp">
                <th colSpan={4} scope="colgroup">
                  {group.title}
                  {group.sub && <span> &middot; {group.sub}</span>}
                </th>
              </tr>
              {group.rows.map(({ event, name, hint, whatsappOnly, isNew }) => {
                // A reminder is optional: an unticked box is not a warning.
                const silent = !whatsappOnly && !reaches(choices, event);
                return (
                  <tr key={event} className={silent ? "ev warnrow" : "ev"}>
                    <th scope="row">
                      {name}
                      {isNew && <span className="badge new-badge">New</span>}
                      <small>{hint}</small>
                      {silent && (
                        <span className="rowwarn" role="status">
                          Every channel is off for this. You will not be told
                          when it happens.
                        </span>
                      )}
                      {whatsappOnly && whatsapp.on && choices[event].WHATSAPP && (
                        <fieldset className="opts">
                          <legend>When</legend>
                          <label>
                            <input
                              type="radio"
                              name="reminder-when"
                              checked={!choices.DUE_REMINDER_EVE.WHATSAPP}
                              disabled={busy}
                              onChange={() => setEve(false)}
                            />
                            <span>On the morning it is due, at 8:00 am India time</span>
                          </label>
                          <label>
                            <input
                              type="radio"
                              name="reminder-when"
                              checked={choices.DUE_REMINDER_EVE.WHATSAPP}
                              disabled={busy}
                              onChange={() => setEve(true)}
                            />
                            <span>The morning before as well</span>
                          </label>
                          <p className="fixed">
                            <strong>Which tasks:</strong> open tasks you own that
                            have a due date. Tasks you only follow, and tasks with
                            no due date, are not included. At most 5 messages a
                            morning.
                          </p>
                        </fieldset>
                      )}
                    </th>
                    {NOTIFICATION_CHANNELS.map((channel) => {
                      if (whatsappOnly && channel !== "WHATSAPP") {
                        return (
                          <td key={channel}>
                            <span className="na">
                              <span className="mob">{CHANNEL_NAMES[channel]}: </span>
                              Not offered
                            </span>
                          </td>
                        );
                      }
                      const unavailable = channel === "WHATSAPP" && !whatsapp.on;
                      return (
                        <td key={channel}>
                          <label className={unavailable ? "chan off" : "chan"}>
                            <input
                              type="checkbox"
                              name={`${event}-${channel}`}
                              checked={choices[event][channel]}
                              disabled={unavailable || busy}
                              aria-describedby={unavailable ? "wa-why" : undefined}
                              onChange={(e) =>
                                change({
                                  ...choices,
                                  [event]: {
                                    ...choices[event],
                                    [channel]: e.target.checked,
                                  },
                                })
                              }
                            />
                            <span className="chname">
                              {CHANNEL_NAMES[channel]}
                              {unavailable && (
                                <span className="chnote"> (not turned on)</span>
                              )}
                              <span className="sr"> for {name}</span>
                            </span>
                          </label>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="fresh">
        Starting settings for everyone: the daily digest on, and the three events
        above sent right away in the app and by email. WhatsApp stays off until
        you turn it on.
      </p>
      <div className="pffoot nfoot">
        <button
          className="btn btn-secondary"
          type="button"
          disabled={busy}
          aria-disabled={busy || undefined}
          onClick={() => change(startingChoices())}
        >
          Restore starting settings
        </button>
        {busy ? (
          <button className="btn btn-primary" type="submit" disabled aria-disabled="true">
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
