import { createFileRoute, redirect } from "@tanstack/react-router";
import { Loader2Icon, TerminalIcon } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/components/app/brand";
import { BrandPanel } from "@/components/app/brand-panel";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { safeRedirect } from "@/lib/safe-redirect";
import { searchParams, string } from "@/lib/search-params";
import { clearCachedSessionUser, setCachedSessionUser } from "@/lib/session-cache";
import { getSessionUser, getSignInOptions } from "@/server/session";

const signInSearch = searchParams({
  redirect: string,
  /** Set by Better Auth when Microsoft sign-in fails or is refused. */
  error: string,
});

export const Route = createFileRoute("/sign-in")({
  validateSearch: signInSearch,
  beforeLoad: async ({ search }) => {
    const user = await getSessionUser();
    if (user) {
      setCachedSessionUser(user);
      const target = safeRedirect(search.redirect);
      // Better Auth's endpoints (connecting Claude goes back to `/api/auth/oauth2/authorize`)
      // aren't pages the router knows: load them as a document.
      throw redirect({ href: target, reloadDocument: target.startsWith("/api/") });
    }
    clearCachedSessionUser();
  },
  loader: () => getSignInOptions(),
  component: SignInPage,
});

function SignInPage() {
  // undefined only if the options server call failed (a dev-server hiccup); show the fallback.
  const options = Route.useLoaderData() as Awaited<ReturnType<typeof getSignInOptions>> | undefined;
  const search = Route.useSearch();
  const callbackURL = safeRedirect(search.redirect);
  const [error, setError] = useState<string | null>(
    search.error
      ? "Sign-in was refused. Use your @rlpackaging.ca Microsoft 365 account, or the address an admin added for you."
      : null,
  );
  const [pending, setPending] = useState(false);

  const signInWithMicrosoft = async () => {
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.social({
      provider: "microsoft",
      callbackURL,
      // Trying again after a refusal still goes where they were going.
      errorCallbackURL: `/sign-in?redirect=${encodeURIComponent(callbackURL)}`,
    });
    if (error) {
      setError(error.message ?? "Couldn't start Microsoft sign-in.");
      setPending(false);
    }
  };

  const devSignIn = async () => {
    setPending(true);
    setError(null);
    const response = await fetch("/api/test/sign-in", { method: "POST", body: "{}" });
    if (response.ok) {
      window.location.assign(callbackURL);
    } else {
      setError("Dev sign-in failed.");
      setPending(false);
    }
  };

  return (
    <main className="bg-sidebar grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <BrandPanel />
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark className="size-9" />
            <span className="text-lg font-semibold tracking-tight">RL One</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">Sign in to RL One</h1>
          <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
            Use your @rlpackaging.ca Microsoft account, the same one you use for Outlook and Teams.
          </p>
          <div className="mt-8 grid gap-3">
            {options?.microsoft ? (
              <Button size="lg" onClick={signInWithMicrosoft} disabled={pending} className="h-11">
                {pending ? <Loader2Icon className="animate-spin" /> : <MicrosoftLogo />}
                Sign in with Microsoft
              </Button>
            ) : (
              <p className="text-muted-foreground bg-card shadow-card rounded-lg px-4 py-3 text-sm">
                Sign-in isn't available right now. Contact IT.
              </p>
            )}
            {options?.devSignIn && (
              <Button
                variant="outline"
                size="lg"
                onClick={devSignIn}
                disabled={pending}
                className="h-11"
              >
                <TerminalIcon />
                Dev sign-in (local only)
              </Button>
            )}
            {error && (
              <p className="text-critical-ink bg-critical-soft rounded-lg px-3 py-2 text-sm">
                {error}
              </p>
            )}
          </div>
          <p className="text-muted-foreground mt-10 border-t pt-6 text-xs leading-relaxed">
            New to RL One? Sign in once, then an admin sets up your access.
          </p>
        </div>
      </div>
    </main>
  );
}

function MicrosoftLogo() {
  return (
    <svg viewBox="0 0 21 21" className="size-4" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}
