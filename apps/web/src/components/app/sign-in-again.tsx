import { type MouseEvent, useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  getSignedOut,
  onSignedOut,
  SIGNED_IN_CHANNEL,
  SIGNED_IN_PAGE,
  setCachedSessionUser,
} from "@/lib/session-cache";
import { getSessionUser, type SessionUser } from "@/server/session";

const SIGN_IN = `/sign-in?redirect=${encodeURIComponent(SIGNED_IN_PAGE)}`;

/** A window of its own, so this page and what is typed on it stay; a new tab if that is blocked. */
const openSignIn = (event: MouseEvent) => {
  if (window.open(SIGN_IN, "rl-one-sign-in", "popup,width=520,height=720")) event.preventDefault();
};

/**
 * Asks somebody whose session ended to sign in again over the page they were on, with everything
 * they typed still behind it (`lib/session-cache.ts`). It closes by itself once they are back,
 * and what they were saving is then sent.
 */
export function SignInAgain({ user }: { readonly user: SessionUser }) {
  const signedOut = useSyncExternalStore(onSignedOut, getSignedOut, () => undefined);
  const asking = signedOut !== undefined;
  const [other, setOther] = useState<SessionUser | null>(null);

  useEffect(() => {
    if (!asking) return;
    setOther(null);
    let current = true;
    const look = async () => {
      const now = await getSessionUser().catch(() => null);
      if (!current || now === null) return;
      if (now.id === user.id) setCachedSessionUser(now);
      else setOther(now);
    };
    const channel = new BroadcastChannel(SIGNED_IN_CHANNEL);
    channel.onmessage = () => void look();
    // A window that couldn't say so: they come back to this one.
    const onBack = () => void look();
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      current = false;
      channel.close();
      window.removeEventListener("focus", onBack);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [asking, user.id]);

  return (
    <AlertDialog open={asking}>
      <AlertDialogContent className="sm:max-w-[460px]">
        <AlertDialogHeader>
          <AlertDialogTitle>You were signed out</AlertDialogTitle>
          <AlertDialogDescription>
            What you typed is still on this page. Sign in again as {user.email} in the window that
            opens, then carry on here.
            {signedOut?.saving && " What you were saving is saved as soon as you are signed in."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {other && (
          <p
            role="alert"
            className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm text-pretty"
          >
            You signed in as {other.email}, but this page was opened by {user.email}. Sign in as{" "}
            {user.email} to keep what is typed here, or{" "}
            <button
              type="button"
              className="font-medium underline underline-offset-2"
              onClick={() => window.location.reload()}
            >
              start this page again
            </button>{" "}
            without it.
          </p>
        )}
        <AlertDialogFooter>
          <Button asChild>
            <a href={SIGN_IN} target="_blank" rel="noopener opener" onClick={openSignIn}>
              Sign in
            </a>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
