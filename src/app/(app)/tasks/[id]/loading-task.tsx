const Lines = ({ widths }: { widths: string[] }) =>
  widths.map((width, line) => (
    <span className="skel" key={line} style={{ width }} />
  ));

export function TaskLoading() {
  return (
    <>
      <div className="detail task" aria-hidden="true">
        <section className="panel">
          <Lines widths={["60%", "100%", "80%"]} />
        </section>
        <section className="panel">
          <Lines widths={["60%", "35%"]} />
        </section>
        <div className="side">
          <section className="panel">
            {[0, 1, 2, 3].map((fact) => (
              <div key={fact}>
                <Lines widths={["40%", "70%"]} />
                <br />
              </div>
            ))}
          </section>
          <section className="panel">
            <Lines widths={["30%", "55%"]} />
          </section>
        </div>
      </div>
      <p role="status">Loading task...</p>
    </>
  );
}
