import { createFileRoute, redirect } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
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
    if (await getSessionUser()) throw redirect({ href: safeRedirect(search.redirect) });
  },
  loader: () => getSignInOptions(),
  component: SignInPage,
});

function SignInPage() {
  const options = Route.useLoaderData();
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
    <main className="mx-auto flex min-h-screen max-w-sm items-center px-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Sign in to RL One</CardTitle>
          <CardDescription>Use your @rlpackaging.ca Microsoft 365 account.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {options.microsoft ? (
            <Button onClick={signInWithMicrosoft} disabled={pending}>
              Sign in with Microsoft
            </Button>
          ) : (
            <p className="text-muted-foreground text-sm">
              Microsoft sign-in isn't configured on this server yet.
            </p>
          )}
          {options.devSignIn && (
            <Button variant="outline" onClick={devSignIn} disabled={pending}>
              Dev sign-in (local only)
            </Button>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
        </CardContent>
      </Card>
    </main>
  );
}
