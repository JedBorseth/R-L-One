import type { QuotingSetup } from "@rl-one/domain";
import { quotingSettings, ratesKeys } from "@rl-one/domain/quoting";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { QuotingSettingsCard } from "@/components/quotes/settings/quoting-settings-card";
import { RatesCard } from "@/components/quotes/settings/rates-card";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_staff/setup/quoting-rates")({
  component: QuotingRatesPage,
});

function QuotingRatesPage() {
  return (
    <Page>
      <PageHeader
        title="Quoting rates"
        description="Settings every quote shares, then the rate table of each quote type. Changes price new quotes and recalculations; saved quotes keep their prices until they are recalculated."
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

function QuotingRatesContent() {
  const result = useQuotingSetup();
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the quoting settings"
          description="Check your connection and reload the page."
        />
      </Panel>
    ))
    .onSuccess((setup) => <QuotingRatesLoaded setup={setup} />)
    .render();
}

function QuotingRatesLoaded({ setup }: { readonly setup: QuotingSetup }) {
  const ctx = useQuotingContextFor(setup);
  const settings = useMemo(() => quotingSettings(setup.settings), [setup.settings]);
  return (
    <>
      {/* Keyed on what is saved, so a card starts again from the server's values after a save. */}
      <QuotingSettingsCard key={JSON.stringify(settings)} value={settings} />
      {ratesKeys().map(({ key, types }) => (
        <RatesCard
          key={`${key}:${JSON.stringify(setup.rates[key] ?? null)}`}
          ratesKey={key}
          types={types}
          ctx={ctx}
        />
      ))}
    </>
  );
}
