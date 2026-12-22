import { SkeletonRows } from "../../_components/states";

export function TagsLoading() {
  return (
    <>
      <h1>Tags</h1>
      <p role="status">Loading...</p>
      <div className="section">
        <SkeletonRows />
      </div>
    </>
  );
}
