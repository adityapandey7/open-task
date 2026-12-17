// E07 S59: what a new person is told about, and how stored choices change it.
import { describe, expect, it } from "vitest";
import {
  channelsFor,
  NOTIFICATION_CHANNELS,
  overridesOf,
  parseChoices,
  PREFERENCE_EVENTS,
  resolveChoices,
  sameChoices,
  startingChoices,
  type PreferenceRow,
} from "../../src/lib/notification-prefs";

const APP_AND_EMAIL = { IN_APP: true, EMAIL: true, WHATSAPP: false };

describe("the starting settings", () => {
  it("has the digest and exactly the three NT-3 events, in the app and by email", () => {
    expect(PREFERENCE_EVENTS).toEqual([
      "ASSIGNED",
      "MENTIONED",
      "APPROVAL_DECIDED",
      "DAILY_DIGEST",
    ]);
    expect(NOTIFICATION_CHANNELS).toEqual(["IN_APP", "EMAIL", "WHATSAPP"]);
    expect(startingChoices()).toEqual({
      ASSIGNED: APP_AND_EMAIL,
      MENTIONED: APP_AND_EMAIL,
      APPROVAL_DECIDED: APP_AND_EMAIL,
      DAILY_DIGEST: APP_AND_EMAIL,
    });
  });

  it("stores nothing for someone who keeps them", () => {
    expect(overridesOf(startingChoices())).toEqual([]);
  });
});

describe("resolution", () => {
  const rows: PreferenceRow[] = [
    { event: "ASSIGNED", channel: "IN_APP", enabled: false },
    { event: "MENTIONED", channel: "WHATSAPP", enabled: true },
  ];

  it("changes only the event and channel a stored choice names", () => {
    const choices = resolveChoices(rows);
    expect(choices.ASSIGNED).toEqual({ IN_APP: false, EMAIL: true, WHATSAPP: false });
    expect(choices.MENTIONED).toEqual({ IN_APP: true, EMAIL: true, WHATSAPP: true });
    expect(choices.APPROVAL_DECIDED).toEqual(APP_AND_EMAIL);
    expect(choices.DAILY_DIGEST).toEqual(APP_AND_EMAIL);
  });

  it("round trips through what is stored", () => {
    const choices = resolveChoices(rows);
    expect(overridesOf(choices)).toEqual(rows);
    expect(sameChoices(choices, resolveChoices(overridesOf(choices)))).toBe(true);
    expect(sameChoices(choices, startingChoices())).toBe(false);
  });

  it("can turn every channel of every event off", () => {
    const none = PREFERENCE_EVENTS.flatMap((event) =>
      NOTIFICATION_CHANNELS.map((channel) => ({ event, channel, enabled: false })),
    );
    for (const event of PREFERENCE_EVENTS) {
      expect(channelsFor(none, event)).toEqual({ IN_APP: false, EMAIL: false, WHATSAPP: false });
    }
    // What differs from the start is the in-app and email choices only.
    expect(overridesOf(resolveChoices(none))).toHaveLength(8);
  });

  it("sends overdue alerts everywhere, whatever is stored", () => {
    const off: PreferenceRow[] = PREFERENCE_EVENTS.flatMap((event) =>
      NOTIFICATION_CHANNELS.map((channel) => ({ event, channel, enabled: false })),
    );
    for (const event of ["OVERDUE_OWNER", "OVERDUE_MANAGER"] as const) {
      expect(channelsFor(off, event)).toEqual({ IN_APP: true, EMAIL: true, WHATSAPP: true });
    }
  });
});

describe("parsing what the browser sends", () => {
  it("accepts a whole set of choices and drops anything extra", () => {
    const sent = { ...startingChoices(), OTHER: true } as Record<string, unknown>;
    expect(parseChoices(sent)).toEqual(startingChoices());
  });

  it.each([
    ["nothing", undefined],
    ["null", null],
    ["a string", "all"],
    ["an event missing", { ASSIGNED: APP_AND_EMAIL }],
    ["a channel missing", { ...startingChoices(), MENTIONED: { IN_APP: true, EMAIL: true } }],
    ["a value that is not a boolean", { ...startingChoices(), ASSIGNED: { ...APP_AND_EMAIL, EMAIL: "yes" } }],
  ])("refuses %s", (_name, input) => {
    expect(parseChoices(input)).toBeNull();
  });
});
