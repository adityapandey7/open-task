// A route rather than a server function: the page then loads the sign-in screen
// afresh, so nothing rendered while signed in stays in the browser.
import { appOrigin } from "@/server/auth/config";
import { endSession } from "@/server/auth/session";
import { logFailure } from "@/server/log";

// No actor required: anyone, including a deactivated user, may sign out.
export async function POST(request: Request): Promise<Response> {
  // CSRF protection. Browsers send Origin on every POST; anything else is refused.
  const app = appOrigin();
  if (request.headers.get("origin") !== app.origin) {
    return new Response("Forbidden", { status: 403 });
  }
  try {
    await endSession();
  } catch (error) {
    logFailure("sign-out-failed", error);
    // The app's own button shows its message; this text is for a bare post.
    return new Response("Sign-out did not complete. Please try again.", {
      status: 500,
    });
  }
  return new Response(null, {
    status: 303,
    headers: { location: new URL("/sign-in?notice=signed-out", app).href },
  });
}
