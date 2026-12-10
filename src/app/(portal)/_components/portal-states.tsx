// What a portal page shows besides its own content.
import Link from "next/link";

const Skeleton = ({ width, height }: { width: string; height?: number }) => (
  <span className="skel" style={{ width, height }} />
);

/** Before the session is read: nothing about the viewer is known yet. */
export function PortalSkeleton() {
  return (
    <div className="pshell">
      <header className="pbar">
        <div className="pbrand">
          <Skeleton width="140px" />
        </div>
      </header>
      <main className="pmain">
        <Skeleton width="160px" height={24} />
        <Skeleton width="280px" />
        <p className="sr" role="status">
          Loading...
        </p>
      </main>
    </div>
  );
}

/** While the Activity log loads (S39 state 3). */
export function ActivityLoading() {
  return (
    <>
      <h1>Activity</h1>
      <div role="status">
        <span className="sr">Loading your activity...</span>
        <div aria-hidden="true">
          <Skeleton width="22%" height={20} />
          <span className="skel row" />
          <span className="skel row" />
          <span className="skel" style={{ width: "22%", height: 20, marginTop: 24 }} />
          <span className="skel row" />
          <span className="skel row" />
          <span className="skel row" />
        </div>
      </div>
    </>
  );
}

export const PortalNotFound = ({
  to = { href: "/portal", label: "Home", text: "go back to your portal" },
}: {
  to?: { href: string; label: string; text: string };
}) => (
  <>
    <h1>Page not found</h1>
    <p>Check the address, or {to.text}.</p>
    <div className="actions">
      <Link className="btn btn-primary" href={to.href}>
        Go to {to.label}
      </Link>
    </div>
  </>
);

/** While the Home summary loads (S38 state 8). */
export function HomeLoading() {
  return (
    <>
      <h1>Home</h1>
      <div role="status">
        <span className="sr">Loading your summary...</span>
        <div aria-hidden="true">
          <ul className="hsum">
            {[0, 1, 2].map((n) => (
              <li key={n}>
                <span
                  className="skel"
                  style={{ height: 96, margin: 0, borderRadius: 12 }}
                />
              </li>
            ))}
          </ul>
          <div className="hcols">
            <div>
              <Skeleton width="40%" height={20} />
              <span className="skel row" />
              <span className="skel row" />
            </div>
            <div>
              <Skeleton width="40%" height={20} />
              <span className="skel row" />
              <span className="skel row" />
              <span className="skel row" />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** While the Projects list loads (S33 state 5). */
export function ProjectsLoading() {
  return (
    <>
      <h1>Projects</h1>
      <div className="proj" role="status">
        <span className="sr">Loading your projects...</span>
        <div aria-hidden="true">
          <Skeleton width="30%" height={20} />
          <span className="skel row" />
          <span className="skel row" />
          <span className="skel row" />
          <Skeleton width="24%" height={20} />
          <span className="skel row" />
          <span className="skel row" />
        </div>
      </div>
    </>
  );
}

/** While the approvals inbox loads (S36 state 11). */
export function ApprovalsLoading() {
  return (
    <>
      <h1>Approvals</h1>
      <div className="inbox" role="status">
        <span className="sr">Loading approvals...</span>
        <div className="listcol" aria-hidden="true">
          <ul className="alist">
            {[0, 1, 2].map((n) => (
              <li className="aitem" key={n}>
                <Skeleton width="20%" />
                <Skeleton width="75%" />
                <Skeleton width="55%" />
              </li>
            ))}
          </ul>
        </div>
        <div className="detailcol adetail" aria-hidden="true">
          <Skeleton width="15%" />
          <Skeleton width="60%" height={22} />
          <span className="skel row" style={{ height: 200, marginTop: 16 }} />
        </div>
      </div>
    </>
  );
}

/** While the People page loads (S32 state 6). */
export function PeopleLoading() {
  return (
    <>
      <h1>Your team</h1>
      <div className="ppsect" role="status">
        <span className="sr">Loading your team...</span>
        <div aria-hidden="true">
          <Skeleton width="30%" height={20} />
          <span className="skel row" />
          <span className="skel row" />
          <span className="skel row" />
        </div>
      </div>
    </>
  );
}

/** While a task loads (S33 state 23). */
export function TaskLoading() {
  return (
    <>
      <p className="crumb">
        <Link href="/portal/projects">Projects</Link>
      </p>
      <div role="status">
        <span className="sr">Loading the task...</span>
        <div aria-hidden="true">
          <Skeleton width="12%" />
          <Skeleton width="60%" height={28} />
          <span className="skel row" style={{ height: 120 }} />
          <span className="skel row" style={{ height: 80 }} />
          <span className="skel row" style={{ height: 160 }} />
        </div>
      </div>
    </>
  );
}
