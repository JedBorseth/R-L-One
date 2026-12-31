import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { SIGNED_IN_CHANNEL } from "@/lib/session-cache";

/**
 * Where the window opened by "You were signed out" ends up (`components/app/sign-in-again.tsx`):
 * it tells the page that is waiting, and closes.
 */
export const Route = createFileRoute("/signed-in")({ component: SignedIn });

function SignedIn() {
  useEffect(() => {
    const channel = new BroadcastChannel(SIGNED_IN_CHANNEL);
    channel.postMessage("signed in");
    channel.close();
    window.close();
  }, []);
  return (
    <main className="grid min-h-screen place-items-center px-6 text-center">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">You are signed in</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Close this window and go back to RL One. What you typed is still there.
        </p>
      </div>
    </main>
  );
}
