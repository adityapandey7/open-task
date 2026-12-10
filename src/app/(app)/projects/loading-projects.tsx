import { SkeletonRows } from "../_components/states";

export function ProjectsAreaLoading() {
  return (
    <>
      <h1>Projects</h1>
      <p role="status">Loading...</p>
      <div className="section">
        <SkeletonRows />
      </div>
    </>
  );
}
