// What My profile says about times (S40 mockup). Pure: shared by the server and
// the page.
import { weekdayDay } from "./dates";
import { whenOf } from "./portal-activity";
import { localToday } from "./work-day";

/** "Tue 8 Dec 2026, 4:12 pm" in the workspace's time zone. */
export function consentMoment(at: Date): string {
  const localDay = localToday(at);
  return `${weekdayDay(localDay)} ${localDay.getUTCFullYear()}, ${whenOf(at, at).time}`;
}
