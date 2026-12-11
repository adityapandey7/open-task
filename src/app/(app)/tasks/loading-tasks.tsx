import { GroupLoading } from "../_components/group-loading";
import { SkeletonRows } from "../_components/states";

export function TasksLoading() {
  return (
    <>
      <h1>Tasks</h1>
      <p role="status">Loading tasks...</p>
      <GroupLoading />
      <div className="section">
        <SkeletonRows rows={4} />
      </div>
    </>
  );
}
