import { createFileRoute, redirect } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { Loader2Icon, TerminalIcon } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/components/app/app-sidebar";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { clearCachedSessionUser, setCachedSessionUser } from "@/lib/session-cache";
import { getSessionUser, getSignInOptions } from "@/server/session";

const SignInSearch = Schema.Struct({
  redirect: Schema.optional(Schema.String),
  /** Set by Better Auth when Microsoft sign-in fails or is refused. */
  error: Schema.optional(Schema.String),
});

/** Only same-site paths, so a crafted link can't bounce a user to another site. */
const safeRedirect = (target: string | undefined) =>
  target?.startsWith("/") && !target.startsWith("//") ? target : "/";

export const Route = createFileRoute("/sign-in")({
  validateSearch: Schema.toStandardSchemaV1(SignInSearch),
  beforeLoad: async ({ search }) => {
    const user = await getSessionUser();
    if (user) {
      setCachedSessionUser(user);
      throw redirect({ href: safeRedirect(search.redirect) });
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
    search.error ? "Sign-in was refused. Use your @rlpackaging.ca Microsoft 365 account." : null,
  );
  const [pending, setPending] = useState(false);

  const signInWithMicrosoft = async () => {
    setPending(true);
    setError(null);
    const { error } = await authClient.signIn.social({
      provider: "microsoft",
      callbackURL,
      errorCallbackURL: "/sign-in",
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
          <p className="text-muted-foreground mt-1.5 text-sm">
            Use your @rlpackaging.ca Microsoft 365 account.
          </p>
          <div className="mt-8 grid gap-3">
            {options?.microsoft ? (
              <Button size="lg" onClick={signInWithMicrosoft} disabled={pending} className="h-11">
                {pending ? <Loader2Icon className="animate-spin" /> : <MicrosoftLogo />}
                Sign in with Microsoft
              </Button>
            ) : (
              <p className="text-muted-foreground bg-card shadow-card rounded-lg px-4 py-3 text-sm">
                Microsoft sign-in isn't configured on this server yet.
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
          <p className="text-muted-foreground mt-10 text-xs">
            Staff only. Customers follow the order-status link in their email.
          </p>
        </div>
      </div>
    </main>
  );
}

function BrandPanel() {
  return (
    <div className="relative hidden overflow-hidden p-3 lg:block">
      <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl bg-[oklch(0.24_0.02_60)] p-10 text-[oklch(0.96_0.01_75)]">
        {/* Corrugated flute pattern, in the brand amber. */}
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.16]"
          aria-hidden
        >
          <defs>
            <pattern id="flutes" width="28" height="14" patternUnits="userSpaceOnUse">
              <path
                d="M0 7 Q7 0 14 7 T28 7"
                fill="none"
                stroke="oklch(0.75 0.14 60)"
                strokeWidth="1.2"
              />
            </pattern>
            <radialGradient id="fade" cx="80%" cy="10%" r="90%">
              <stop offset="0" stopColor="white" stopOpacity="1" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </radialGradient>
            <mask id="fade-mask">
              <rect width="100%" height="100%" fill="url(#fade)" />
            </mask>
          </defs>
          <rect width="100%" height="100%" fill="url(#flutes)" mask="url(#fade-mask)" />
        </svg>
        <div className="absolute -top-32 -right-24 size-96 rounded-full bg-[oklch(0.66_0.15_55)] opacity-25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <BrandMark className="size-9" />
          <span className="text-lg font-semibold tracking-tight">RL One</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-[2rem] leading-[1.15] font-semibold tracking-[-0.03em]">
            Every quote, job, pallet and invoice in one place.
          </p>
          <p className="mt-4 text-sm text-[oklch(0.8_0.01_75)]">
            The order book, the machine schedule and the stock room for RL Packaging.
          </p>
        </div>
        <div className="relative flex gap-8 text-xs text-[oklch(0.75_0.01_75)]">
          <span>Estimating</span>
          <span>Sales</span>
          <span>Production</span>
          <span>Despatch</span>
          <span>Invoicing</span>
        </div>
      </div>
    </div>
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
