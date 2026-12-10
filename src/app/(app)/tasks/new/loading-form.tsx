import { NewTaskHeader } from "./header";

export function NewTaskLoading() {
  return (
    <>
      <NewTaskHeader />
      <div className="form" aria-hidden="true">
        {[0, 1, 2, 3].map((field) => (
          <div key={field}>
            <span className="skel" style={{ width: "20%" }} />
            <span className="skel row" />
            <br />
          </div>
        ))}
      </div>
      <p role="status">Loading...</p>
    </>
  );
}
