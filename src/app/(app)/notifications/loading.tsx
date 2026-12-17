// While the notifications page loads: the heading stays, and shapes stand in for
// the list (E07 S58 mockup).
import { NotificationHead } from "../_components/notifications/notification-list";

export default function NotificationsLoading() {
  return (
    <div className="npage">
      <NotificationHead busy={false} disabled />
      <p className="pfloading" role="status">
        Loading your notifications...
      </p>
      <div className="nwrap" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((n) => (
          <div className="nskel" key={n}>
            <span className="c" />
            <span>
              <span className="skel" style={{ width: "85%" }} />
              <span className="skel" style={{ width: "60%" }} />
              <span className="skel" style={{ width: "35%" }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
