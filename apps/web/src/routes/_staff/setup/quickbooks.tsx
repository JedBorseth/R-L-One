import { useAtomSet } from "@effect/atom-react";
import type { QuickBooksCheck, QuickBooksStatus } from "@rl-one/domain";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CheckCircle2Icon, Loader2Icon, PlugIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { FormAlert } from "@/components/stock/form-alert";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { endOn } from "@/lib/sentence";
import {
  checkQuickBooksConnectionMutation,
  disconnectQuickBooksMutation,
  quickBooksKey,
  quickBooksStatusAtom,
  startQuickBooksConnectionMutation,
} from "@/rpc/quickbooks";

/**
 * The connection to RL Packaging's QuickBooks Online company (docs/quickbooks.md). An admin
 * connects it by approving RL One on Intuit's page; Intuit sends them back here through
 * `/quickbooks/callback`, which adds `?connected=1` or `?error=`.
 */
export const Route = createFileRoute("/_staff/setup/quickbooks")({
  validateSearch: searchParams({ connected: string, error: string }),
  component: QuickBooksPage,
});

function QuickBooksPage() {
  const search = Route.useSearch();
  return (
    <Page
      title="QuickBooks"
      description="The link between RL One and the company's QuickBooks Online books."
    >
      {search.connected !== undefined && (
        <div
          role="status"
          className="bg-success-soft text-success-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
          QuickBooks is connected.
        </div>
      )}
      {search.error !== undefined && <FormAlert message={search.error} />}
      <QueryView atom={quickBooksStatusAtom}>
        {(status) => <Connection status={status} />}
      </QueryView>
    </Page>
  );
}

const ENVIRONMENT: Record<"sandbox" | "production", string> = {
  sandbox: "Sandbox (Intuit's test company)",
  production: "Live books",
};

function Connection({ status }: { readonly status: QuickBooksStatus }) {
  const { canCall } = useAccess();
  const navigate = useNavigate();
  const canConnect = canCall("startQuickBooksConnection");
  const start = useAtomSet(startQuickBooksConnectionMutation, { mode: "promiseExit" });
  const check = useAtomSet(checkQuickBooksConnectionMutation, { mode: "promiseExit" });
  const disconnect = useAtomSet(disconnectQuickBooksMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState<"connect" | "check" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<QuickBooksCheck | null>(null);
  const [confirming, setConfirming] = useState(false);

  const clearMessages = () =>
    navigate({ to: "/setup/quickbooks", search: {}, replace: true }).catch(() => undefined);

  const connect = async () => {
    setBusy("connect");
    setError(null);
    const exit = await start({ payload: { origin: window.location.origin } });
    if (Exit.isSuccess(exit)) {
      window.location.assign(exit.value.url);
      return;
    }
    setBusy(null);
    setError(describeExit(exit) ?? "RL One couldn't start connecting to QuickBooks.");
  };

  const runCheck = async () => {
    setBusy("check");
    setError(null);
    await clearMessages();
    const exit = await check({ payload: undefined, reactivityKeys: [quickBooksKey] });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      setChecked(exit.value);
      toast.success("QuickBooks answered");
    } else {
      setChecked(null);
      setError(describeExit(exit) ?? "QuickBooks couldn't be reached.");
    }
  };

  if (!status.configured) {
    return (
      <Section title="Not set up">
        <p className="text-muted-foreground text-sm">
          This site doesn't have the Intuit app's keys yet, so it can't connect to QuickBooks.
          Whoever deploys RL One adds them (docs/quickbooks.md, "Keys").
        </p>
      </Section>
    );
  }

  const connection = status.connection;
  if (connection === null) {
    return (
      <Section
        title="Not connected"
        actions={
          canConnect && (
            <Button onClick={connect} disabled={busy !== null}>
              {busy === "connect" ? <Loader2Icon className="animate-spin" /> : <PlugIcon />}
              Connect to QuickBooks
            </Button>
          )
        }
      >
        <div className="space-y-2 text-sm">
          <p>
            Connecting takes you to Intuit's page. Sign in with a QuickBooks admin login, choose the
            company and approve RL One. You come back here when it's done.
          </p>
          <p className="text-muted-foreground">
            These keys reach: {status.environment ? ENVIRONMENT[status.environment] : "—"}.
            {!canConnect && " Only an admin can connect QuickBooks."}
          </p>
          <Refusal message={error} />
        </div>
      </Section>
    );
  }

  return (
    <>
      <Section
        title={connection.company.name}
        description={ENVIRONMENT[connection.environment]}
        actions={
          <>
            <Button variant="outline" onClick={runCheck} disabled={busy !== null}>
              {busy === "check" ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
              Check connection
            </Button>
            {canConnect && (
              <Button
                variant="outline"
                onClick={() => setConfirming(true)}
                disabled={busy !== null}
              >
                <UnplugIcon />
                Disconnect
              </Button>
            )}
          </>
        }
      >
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Connected</dt>
          <dd>
            {dateTime(connection.connectedAt)}
            {connection.connectedBy && ` by ${connection.connectedBy}`}
          </dd>
          <dt className="text-muted-foreground">Last reached</dt>
          <dd>{connection.lastUsedAt ? dateTime(connection.lastUsedAt) : "—"}</dd>
          <dt className="text-muted-foreground">Renew by</dt>
          <dd>{dateTime(connection.expiresAt)} (RL One renews it every day)</dd>
          <dt className="text-muted-foreground">Country</dt>
          <dd>{connection.company.country ?? "—"}</dd>
          <dt className="text-muted-foreground">Home currency</dt>
          <dd>
            {connection.company.homeCurrency ?? "—"}
            {connection.company.multiCurrency ? ", multi-currency on" : ", multi-currency off"}
          </dd>
        </dl>
        {connection.lastError !== null && (
          <div className="mt-3">
            <FormAlert message={connection.lastError} />
          </div>
        )}
        {error !== null && (
          <div className="mt-3">
            <Refusal message={error} />
          </div>
        )}
      </Section>
      {checked !== null && <CheckResult check={checked} />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Disconnect QuickBooks?"
        description="RL One stops reaching QuickBooks, and Intuit is told to drop its access. Nothing in QuickBooks is changed or deleted. An admin can connect again at any time."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          const exit = await disconnect({ payload: undefined, reactivityKeys: [quickBooksKey] });
          if (Exit.isSuccess(exit)) {
            setChecked(null);
            await clearMessages();
            toast.success("QuickBooks disconnected");
          }
          return exit;
        }}
      />
    </>
  );
}

function CheckResult({ check }: { readonly check: QuickBooksCheck }) {
  const active = check.taxCodes.filter((t) => t.active);
  return (
    <Section
      title="What QuickBooks holds"
      description={`Read from QuickBooks ${endOn(dateTime(check.checkedAt))}`}
    >
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-muted-foreground">Customers</dt>
        <dd>{check.customerCount.toLocaleString("en-CA")}</dd>
        <dt className="text-muted-foreground">Sales tax codes</dt>
        <dd>
          {active.length === 0
            ? "None set up"
            : active
                .map((t) => (t.description ? `${t.name} (${t.description})` : t.name))
                .join(", ")}
        </dd>
      </dl>
    </Section>
  );
}
