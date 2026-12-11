// The Calendar's month on its way (S56 mockup state 6): the real day numbers
// of the month asked for, dimmed, with placeholder chips, so nobody reads one
// month's tasks under another's name. Used for the first load and while the
// month changes. No hooks: the server renders it as a loading fallback too.
import { monthGrid, shortMonth, WEEKDAY_NAMES } from "@/lib/calendar";

/** A steady, made-up number of placeholder chips for a day. */
const placeholders = (iso: string) => (Number(iso.slice(8, 10)) * 7) % 4;

export function CalendarSkeleton({ month }: { month: string }) {
  const grid = monthGrid(month);
  return (
    <div className="calskel" aria-hidden="true" data-testid="calendar-loading">
      <div className="cal">
        <div className="calw">
          {WEEKDAY_NAMES.map((name) => (
            <div key={name}>{name.slice(0, 3)}</div>
          ))}
        </div>
        {grid.weeks.map((week) => (
          <div className="calg" key={week[0].iso}>
            {week.map((day) => (
              <div
                key={day.iso}
                className={`day${day.inMonth ? "" : " out"}${day.weekday > 4 ? " we" : ""}`}
              >
                <span className="dn">
                  {day.date}
                  {day.date === 1 || day.iso === grid.weeks[0][0].iso ? (
                    <small className="mlabel">{shortMonth(day.iso)}</small>
                  ) : null}
                </span>
                {day.inMonth &&
                  Array.from({ length: placeholders(day.iso) }, (_, at) => (
                    <span className="skel chipskel" key={at} />
                  ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      <table className="mgrid">
        <thead>
          <tr>
            {WEEKDAY_NAMES.map((name) => (
              <th key={name}>{name[0]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.weeks.map((week) => (
            <tr key={week[0].iso}>
              {week.map((day) => (
                <td key={day.iso} className={day.inMonth ? undefined : "out"}>
                  <span className="mday">
                    <span className="num">{day.date}</span>
                    <span className="dots" />
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
