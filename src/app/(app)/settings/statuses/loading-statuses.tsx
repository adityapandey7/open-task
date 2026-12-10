import { SkeletonRows } from "../../_components/states";

export function StatusesLoading() {
  return (
    <>
      <h1>Task statuses</h1>
      <p role="status">Loading...</p>
      <div className="section">
        <SkeletonRows rows={4} />
      </div>
      <div className="section" aria-hidden="true">
        <SkeletonRows rows={1} />
      </div>
    </>
  );
}
