"use client";

// The toast after a rule is saved or stopped (E08 S66 mockup 8): said once, so a
// reload does not say it again, and gone after a few seconds.
import { useEffect, useState } from "react";

export function RuleToast({ text }: { text: string }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
    const timer = setTimeout(() => setShown(false), 8000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="rc-toastzone">
      {shown && (
        <div className="rc-toast" role="status">
          {text}
        </div>
      )}
    </div>
  );
}
