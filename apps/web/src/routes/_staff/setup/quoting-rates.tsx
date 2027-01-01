import { QuotingSetup } from "@rl-one/domain";
import { quotingSettings, ratesKeys } from "@rl-one/domain/quoting";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, LockIcon } from "lucide-react";
import { useMemo } from "react";
import { NeedsRole } from "@/components/app/needs-role";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { QuotingSettingsCard } from "@/components/quotes/settings/quoting-settings-card";
import { RatesCard } from "@/components/quotes/settings/rates-card";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { whoCan } from "@/lib/who-can";

export const Route = createFileRoute("/_staff/setup/quoting-rates")({
  component: QuotingRatesPage,
});

function QuotingRatesPage() {
  return (
    <Page>
      <PageHeader
        title="Quoting rates"
        description="Settings every quote shares, then the rate table of each quote type. Changes price new quotes and recalculations, from now or from a date you pick; saved quotes keep their prices until they are recalculated."
        actions={<AreaHistoryButton area="quotingRates" title="Quoting rates" />}
      />
      <ClientOnly fallback={<LoadingState />}>
        <QuotingRatesContent />
      </ClientOnly>
    </Page>
  );
}

function LoadingState() {
  return (
    <>
      <Skeleton className="h-[420px] rounded-xl" />
      <Skeleton className="h-[320px] rounded-xl" />
    </>
  );
}

/** The rates and costing settings are costs: shown only to staff with `costs.view`. */
function QuotingRatesContent() {
  if (!useAccess().can("costs.view")) {
    return (
      <Panel>
        <EmptyMessage
          icon={LockIcon}
          title="Quoting rates are costs"
          description={`Your role can't see costs, so the rate tables are hidden. ${whoCan("costs.view")} can.`}
        />
      </Panel>
    );
  }
  return <QuotingRatesLoader />;
}

function QuotingRatesLoader() {
  const result = useQuotingSetup();
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the quoting settings"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((setup) => <QuotingRatesLoaded setup={setup} />)
    .render();
}

function QuotingRatesLoaded({ setup }: { readonly setup: QuotingSetup }) {
  // The tables as they are saved: a row on a machine shows Setup › Machines' figures beside its
  // own, and saving never writes them into the table.
  const own = useMemo(() => new QuotingSetup({ ...setup, machines: [] }), [setup]);
  const ctx = useQuotingContextFor(own);
  const settings = useMemo(() => quotingSettings(setup.settings), [setup.settings]);
  const access = useAccess();
  return (
    <>
      {!access.canCall("setQuotingRates") && (
        <NeedsRole what="Changing quoting rates" permission="rates.edit" />
      )}
      {/* Keyed on what is saved, so a card starts again from the server's values after a save. */}
      <QuotingSettingsCard
        key={JSON.stringify(settings)}
        value={settings}
        fx={setup.fx}
        readOnly={!access.canCall("updateQuotingSettings")}
      />
      {ratesKeys().map(({ key, types }) => (
        <RatesCard
          key={`${key}:${JSON.stringify(setup.rates[key] ?? null)}`}
          ratesKey={key}
          types={types}
          ctx={ctx}
          readOnly={!access.canCall("setQuotingRates")}
        />
      ))}
    </>
  );
}
