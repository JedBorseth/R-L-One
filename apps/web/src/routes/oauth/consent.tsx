import { createFileRoute } from "@tanstack/react-router";
import {
  CircleAlertIcon,
  EyeIcon,
  HourglassIcon,
  Link2OffIcon,
  Loader2Icon,
  PencilIcon,
  ShieldAlertIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { BrandMark } from "@/components/app/brand";
import { BrandPanel } from "@/components/app/brand-panel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { authorizePathFor, signInPathFor } from "@/lib/oauth-query";
import { type ConsentRequest, getConsentRequest } from "@/server/connect-claude";
import { getSessionUser, type SessionUser } from "@/server/session";

/**
 * Where Better Auth's OAuth server asks a signed-in member of staff to approve an app (Claude)
 * reading RL One as them (`consentPage` in `server/auth-options.ts`). It arrives with a
 * signed query; Allow or Deny posts that query back to Better Auth, which answers with where
 * to send the browser: back to the app with a code, or with `access_denied`.
 *
 * The query is read from `window.location.search` as it is, never through the router's
 * search parsing, which re-encodes values and would break the signature.
 */
export const Route = createFileRoute("/oauth/consent")({
  beforeLoad: async () => ({ user: await getSessionUser() }),
  component: ConsentPage,
  head: () => ({ meta: [{ title: "Connect to RL One" }] }),
});

type State =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly query: string; readonly request: ConsentRequest }
  | { readonly kind: "failed" };

function ConsentPage() {
  const { user } = Route.useRouteContext();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const query = window.location.search.replace(/^\?/, "");
    if (!user) {
      // Sign in, then start the authorize request again: it comes back here, freshly signed.
      const here = `${window.location.pathname}${window.location.search}`;
      window.location.replace(signInPathFor(authorizePathFor(query) ?? here));
      return;
    }
    getConsentRequest({ data: query }).then(
      (request) => setState({ kind: "ready", query, request }),
      () => setState({ kind: "failed" }),
    );
  }, [user]);

  return (
    <main className="bg-sidebar grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <BrandPanel />
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark className="size-9" />
            <span className="text-lg font-semibold tracking-tight">RL One</span>
          </div>
          {!user || state.kind === "loading" ? (
            <div className="text-muted-foreground flex items-center gap-2 text-sm" aria-busy>
              <Loader2Icon className="size-4 animate-spin" />
              Checking the request…
            </div>
          ) : state.kind === "failed" ? (
            <Problem title="Couldn't check the request">
              Something went wrong on our side. Go back to Claude and try connecting again.
            </Problem>
          ) : state.request.ok ? (
            <Consent user={user} query={state.query} request={state.request} />
          ) : (
            <Problem title="Can't connect">{problemText[state.request.reason]}</Problem>
          )}
        </div>
      </div>
    </main>
  );
}

const problemText: Record<Extract<ConsentRequest, { ok: false }>["reason"], string> = {
  invalid:
    "This isn't a valid request to connect to RL One. Start again from Claude: add or connect the RL One connector there.",
  expired: "This request has expired: they last ten minutes. Go back to Claude and connect again.",
  "unknown-client":
    "The app asking to connect isn't registered with RL One any more. Go back to Claude and connect again.",
};

function Problem({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <CircleAlertIcon className="text-critical-ink size-5" />
        <h1 className="text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
      </div>
      <p className="text-muted-foreground mt-3 text-sm">{children}</p>
    </div>
  );
}

const noAccessText: Record<Exclude<SessionUser["status"], "active">, string> = {
  pending: "an admin hasn't given you a role yet.",
  disabled: "an admin has turned off your RL One account.",
  restricted: "you're outside your access hours.",
};

function Consent({
  user,
  query,
  request,
}: {
  readonly user: SessionUser;
  readonly query: string;
  readonly request: Extract<ConsentRequest, { ok: true }>;
}) {
  const [pending, setPending] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Changes are offered only when the app asked for them, and stay the person's choice.
  const [allowWrite, setAllowWrite] = useState(request.asksToWrite);
  const active = user.status === "active";

  const answer = async (accept: boolean) => {
    setPending(accept ? "allow" : "deny");
    setError(null);
    try {
      const response = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Allowing without changes grants what was asked for, less the write scope.
        body: JSON.stringify({
          accept,
          oauth_query: query,
          ...(accept && request.asksToWrite && !allowWrite ? { scope: request.readOnlyScope } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        url?: unknown;
        error_description?: unknown;
        message?: unknown;
      } | null;
      if (response.ok && typeof body?.url === "string") {
        window.location.assign(body.url);
        return;
      }
      const reason = body?.error_description ?? body?.message;
      setError(
        typeof reason === "string"
          ? `Couldn't finish: ${reason}. Go back to Claude and connect again.`
          : "Couldn't finish. Go back to Claude and connect again.",
      );
    } catch {
      setError("Couldn't reach RL One. Check your connection and try again.");
    }
    setPending(null);
  };

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-[-0.02em]">Connect to RL One?</h1>
      <p className="text-muted-foreground mt-1.5 text-sm">
        {request.clientName ? (
          <>
            An app calling itself{" "}
            <span className="text-foreground font-medium">“{request.clientName}”</span> wants to use
            RL One as you.
          </>
        ) : (
          "An app that didn't give its name wants to use RL One as you."
        )}
      </p>

      <dl className="bg-card shadow-card mt-6 grid gap-3 rounded-xl px-4 py-3.5 text-sm">
        <div>
          <dt className="text-muted-foreground text-xs">Signed in as</dt>
          <dd className="font-medium">
            {user.name} <span className="text-muted-foreground font-normal">({user.email})</span>
          </dd>
        </div>
        {request.redirectHost && (
          <div>
            <dt className="text-muted-foreground text-xs">Sends you back to</dt>
            <dd className="font-medium">{request.redirectHost}</dd>
          </div>
        )}
      </dl>

      <ul className="mt-5 grid gap-3 text-sm">
        <Point icon={EyeIcon}>It can read RL One as you: only what your roles let you see.</Point>
        {request.asksToWrite ? (
          <Point icon={PencilIcon}>
            It can also make changes as you, if you tick the box below: only what your roles let you
            change. Claude asks you before each change, and History shows it as you, via AI MCP.
          </Point>
        ) : (
          <Point icon={PencilIcon}>It can't change anything.</Point>
        )}
        <Point icon={Link2OffIcon}>
          You can disconnect it at any time in Claude's settings, under Connectors.
        </Point>
        <Point icon={ShieldAlertIcon}>
          Only allow it if you just asked Claude to connect to RL One.
        </Point>
      </ul>

      {request.asksToWrite && active && (
        <div className="bg-card shadow-card mt-5 flex items-start gap-3 rounded-xl px-4 py-3.5 text-sm">
          <Checkbox
            id="allow-changes"
            className="mt-0.5"
            checked={allowWrite}
            onCheckedChange={(checked) => setAllowWrite(checked === true)}
            aria-describedby="allow-changes-hint"
          />
          <div>
            <label htmlFor="allow-changes" className="cursor-pointer font-medium">
              Let it make changes as you
            </label>
            <p id="allow-changes-hint" className="text-muted-foreground">
              Untick to let it only read. You can connect again later to change this.
            </p>
          </div>
        </div>
      )}

      {!active && (
        <div className="bg-warning-soft text-warning-ink mt-5 flex gap-2 rounded-lg px-3 py-2.5 text-sm">
          <HourglassIcon className="mt-0.5 size-4 shrink-0" />
          <p>
            RL One gives you no access yet: {noAccessText[user.status as keyof typeof noAccessText]}{" "}
            Ask an admin, then connect again.
          </p>
        </div>
      )}

      <div className="mt-6 grid gap-3">
        {active && (
          <Button
            size="lg"
            className="h-11"
            onClick={() => answer(true)}
            disabled={pending !== null}
          >
            {pending === "allow" && <Loader2Icon className="animate-spin" />}
            Allow
          </Button>
        )}
        <Button
          size="lg"
          variant="outline"
          className="h-11"
          onClick={() => answer(false)}
          disabled={pending !== null}
        >
          {pending === "deny" && <Loader2Icon className="animate-spin" />}
          Deny
        </Button>
        {error && (
          <p className="text-critical-ink bg-critical-soft rounded-lg px-3 py-2 text-sm">{error}</p>
        )}
      </div>
    </div>
  );
}

function Point({
  icon: Icon,
  children,
}: {
  readonly icon: typeof EyeIcon;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex gap-2.5">
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </li>
  );
}
