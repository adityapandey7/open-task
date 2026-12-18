// What a person chose to be told about, and where (E07 S59). Pure. The starting
// settings live here; only the choices that differ from them are stored.
import type { NotificationEventKind } from "./notification";

export const PREFERENCE_EVENTS = [
  "ASSIGNED",
  "MENTIONED",
  "APPROVAL_DECIDED",
  "DAILY_DIGEST",
] as const;
export type PreferenceEvent = (typeof PREFERENCE_EVENTS)[number];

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
export const defaultEnabled = (channel: NotificationChannelKind) =>
  channel !== "WHATSAPP";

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
      rows.find((row) => row.event === event && row.channel === channel)
        ?.enabled ?? defaultEnabled(channel),
  );
}

export const startingChoices = (): Choices => resolveChoices([]);

/** What needs storing: only what differs from the starting settings. */
export function overridesOf(choices: Choices): PreferenceRow[] {
  return PREFERENCE_EVENTS.flatMap((event) =>
    NOTIFICATION_CHANNELS.filter(
      (channel) => choices[event][channel] !== defaultEnabled(channel),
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
  return choicesFrom(
    (event, channel) => (events[event] as ChannelChoices)[channel],
  );
}

/** The choice an event falls under; null for one nobody can turn off (overdue). */
export function preferenceEventOf(
  event: NotificationEventKind | "DAILY_DIGEST",
): PreferenceEvent | null {
  return event === "OVERDUE_OWNER" ||
    event === "OVERDUE_MANAGER" ||
    event === "RECURRENCE_SKIPPED" ||
    event === "TEMPLATE_MODE"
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
  event: NotificationEventKind | "DAILY_DIGEST",
): ChannelChoices {
  const chosen = preferenceEventOf(event);
  if (chosen === null) return { IN_APP: true, EMAIL: true, WHATSAPP: true };
  return resolveChoices(rows)[chosen];
}
