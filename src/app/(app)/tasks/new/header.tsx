// Above the form, and above what stands in for it.
import Link from "next/link";

export const NewTaskHeader = () => (
  <>
    <p className="crumb">
      <Link href="/tasks">Tasks</Link>
    </p>
    <div className="phead">
      <div>
        <h1>New task</h1>
      </div>
    </div>
  </>
);
