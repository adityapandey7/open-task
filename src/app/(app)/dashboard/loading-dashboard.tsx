import { ATTENTION_RULES, GROUP_TEXT } from "@/lib/attention-view";
import { SkeletonRows } from "../_components/states";

/** The dashboard before the viewer is known: placeholders where the counts go. */
export function DashboardLoading() {
  return (
    <>
      <h1>Dashboard</h1>
      <p role="status">Loading the dashboard...</p>
      <SummaryLoading />
      <AttentionLoading />
      <div className="section">
        <SkeletonRows rows={4} />
      </div>
    </>
  );
}

/** Four group shells with placeholder rows; the headings are real. */
export function AttentionLoading() {
  return (
    <section className="attn" aria-labelledby="attn-h">
      <div className="sechead">
        <h2 id="attn-h">Needs attention</h2>
      </div>
      <p className="attn-lead">
        Tasks that may slip. A task can appear in more than one group.
        Completed tasks are never listed. Showing the 5 worst in each group.
      </p>
      <div className="aggrid" data-attention="loading">
        {ATTENTION_RULES.map((rule) => (
          <section className="ag" key={rule} aria-labelledby={`ag-${rule}`}>
            <header>
              <h3 id={`ag-${rule}`}>{GROUP_TEXT[rule].title}</h3>
            </header>
            <p className="aghint">{GROUP_TEXT[rule].hint}</p>
            <div aria-hidden="true">
              {Array.from({ length: 3 }, (_, row) => (
                <div className="agrow" key={row}>
                  <span className="skel" style={{ width: "75%" }} />
                  <span className="skel" style={{ width: "55%" }} />
                  <span className="skel" style={{ width: "35%" }} />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

/** The Kanban board on its way (S55): column shells with placeholder cards. */
export function BoardLoading() {
  return (
    <div className="board" aria-hidden="true" data-testid="board-loading">
      {[3, 2, 2, 1].map((cards, column) => (
        <div className="col" key={column}>
          <div className="colhead">
            <span className="skel" style={{ width: "60%", height: 18 }} />
          </div>
          <div className="cards">
            {Array.from({ length: cards }, (_, card) => (
              <div className="skelcard" key={card}>
                <span className="skel" style={{ width: "30%" }} />
                <span className="skel" style={{ width: "85%" }} />
                <span className="skel" style={{ width: "60%" }} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SummaryLoading() {
  return (
    <ul className="stats" aria-hidden="true">
      {Array.from({ length: 5 }, (_, card) => (
        <li key={card}>
          <span className="stat sk">
            <span className="skel" style={{ width: "40%", height: 28 }} />
            <span className="skel" style={{ width: "70%" }} />
          </span>
        </li>
      ))}
    </ul>
  );
}
