"use client";

// Nothing could be shown, not even the shell. This is not a sign-out.
import { AuthScreen } from "./_components/ui";

export default function AppError({ retry }: { retry: () => void }) {
  return (
    <AuthScreen>
      <div className="card">
        <h1>Something went wrong</h1>
        <p>We could not load Open Task. Please try again.</p>
        <button
          className="btn btn-primary btn-block"
          type="button"
          onClick={retry}
        >
          Try again
        </button>
      </div>
    </AuthScreen>
  );
}
