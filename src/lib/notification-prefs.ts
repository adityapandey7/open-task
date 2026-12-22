// What a person chose to be told about, and where (E07 S59). Pure. The starting
// settings live here; only the choices that differ from them are stored.
import type { NotificationEventKind } from "./notification";

export const PREFERENCE_EVENTS = [
  "ASSIGNED",
  "MENTIONED",
  "APPROVAL_DECIDED",
  "DAILY_DIGEST",
  /** WhatsApp only (E10 S87): a reminder on the morning a task you own is due. */
  "DUE_REMINDER",
  /** WhatsApp only: also the morning before. A setting of the reminder, not a row. */
  "DUE_REMINDER_EVE",
] as const;
export type PreferenceEvent = (typeof PREFERENCE_EVENTS)[number];

/** Events that only go to WhatsApp: the other two channels are "Not offered". */
export const WHATSAPP_ONLY_EVENTS: readonly PreferenceEvent[] = [
  "DUE_REMINDER",
  "DUE_REMINDER_EVE",
];
export const isWhatsAppOnly = (event: PreferenceEvent) =>
  WHATSAPP_ONLY_EVENTS.includes(event);

export const NOTIFICATION_CHANNELS = ["IN_APP", "EMAIL", "WHATSAPP"] as const;
export type NotificationChannelKind = (typeof NOTIFICATION_CHANNELS)[number];

export type ChannelChoices = Record<NotificationChannelKind, boolean>;
export type Choices = Record<PreferenceEvent, ChannelChoices>;

/** One stored choice. */
export interface PreferenceRow {
  event: PreferenceEvent;
  channel: NotificationChannelKind;
  enabled: boolean;
}

/**
 * The starting settings: the daily digest and the three instant events, in the
 * app and by email. WhatsApp is off until the person chooses it.
 */
export const defaultEnabled = (
  channel: NotificationChannelKind,
  event?: PreferenceEvent,
) => channel !== "WHATSAPP" && !(event !== undefined && isWhatsAppOnly(event));

function choicesFrom(
  enabled: (event: PreferenceEvent, channel: NotificationChannelKind) => boolean,
): Choices {
  return Object.fromEntries(
    PREFERENCE_EVENTS.map((event) => [
      event,
      Object.fromEntries(
        NOTIFICATION_CHANNELS.map((channel) => [channel, enabled(event, channel)]),
      ),
    ]),
  ) as Choices;
}

/** Every event and channel, from the stored choices over the starting settings. */
export function resolveChoices(rows: readonly PreferenceRow[]): Choices {
  return choicesFrom(
    (event, channel) =>
      // A WhatsApp-only event is never in-app or by email, whatever is stored.
      !(isWhatsAppOnly(event) && channel !== "WHATSAPP") &&
      (rows.find((row) => row.event === event && row.channel === channel)
        ?.enabled ??
        defaultEnabled(channel, event)),
  );
}

export const startingChoices = (): Choices => resolveChoices([]);

/** What needs storing: only what differs from the starting settings. */
export function overridesOf(choices: Choices): PreferenceRow[] {
  return PREFERENCE_EVENTS.flatMap((event) =>
    NOTIFICATION_CHANNELS.filter(
      (channel) => choices[event][channel] !== defaultEnabled(channel, event),
    ).map((channel) => ({ event, channel, enabled: choices[event][channel] })),
  );
}

export const sameChoices = (a: Choices, b: Choices) =>
  PREFERENCE_EVENTS.every((event) =>
    NOTIFICATION_CHANNELS.every(
      (channel) => a[event][channel] === b[event][channel],
    ),
  );

/** A whole set of choices from the browser, or null if it is anything else. */
export function parseChoices(input: unknown): Choices | null {
  if (typeof input !== "object" || input === null) return null;
  const events = input as Record<string, unknown>;
  for (const event of PREFERENCE_EVENTS) {
    const channels = events[event] as Record<string, unknown> | undefined;
    if (typeof channels !== "object" || channels === null) return null;
    for (const channel of NOTIFICATION_CHANNELS) {
      if (typeof channels[channel] !== "boolean") return null;
    }
  }
  // "Also the morning before" only means something with the reminder itself on.
  const reminderOn = (events.DUE_REMINDER as ChannelChoices).WHATSAPP;
  return choicesFrom(
    (event, channel) =>
      !(isWhatsAppOnly(event) && channel !== "WHATSAPP") &&
      (event !== "DUE_REMINDER_EVE" || reminderOn) &&
      (events[event] as ChannelChoices)[channel],
  );
}

/** What the reminder does for a person, from their choices alone (E10 S87). */
export function reminderChoice(choices: Choices): {
  /** The WhatsApp box for Due-date reminder is ticked. */
  on: boolean;
  /** Also the morning before. */
  eve: boolean;
} {
  return {
    on: choices.DUE_REMINDER.WHATSAPP,
    eve: choices.DUE_REMINDER_EVE.WHATSAPP,
  };
}

/** The choice an event falls under; null for one nobody can turn off (overdue). */
export function preferenceEventOf(
  event: NotificationEventKind | PreferenceEvent,
): PreferenceEvent | null {
  return event === "OVERDUE_OWNER" ||
    event === "OVERDUE_MANAGER" ||
    event === "RECURRENCE_SKIPPED" ||
    event === "TEMPLATE_MODE" ||
    // In the app only for now (E10 S86): no email or WhatsApp copy is queued for these.
    event === "REPORT_ARRIVED" ||
    event === "REPORT_DECIDED"
    ? null
    : event;
}

/**
 * Where one event goes for one person, by their choices alone. Overdue alerts
 * go everywhere. WhatsApp here means "wanted": the sender must still check, at
 * delivery, that the person has a number and has opted in.
 */
export function channelsFor(
  rows: readonly PreferenceRow[],
  event: NotificationEventKind | PreferenceEvent,
): ChannelChoices {
  const chosen = preferenceEventOf(event);
  if (chosen === null) return { IN_APP: true, EMAIL: true, WHATSAPP: true };
  return resolveChoices(rows)[chosen];
}
