import { useAtomValue } from "@effect/atom-react";
import { type Quote, seesQuoteWorkings } from "@rl-one/domain";
import { makeQuotingContext, type QuotingContext } from "@rl-one/domain/quoting";
import { ClientOnly, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";
import { customerCopyRefusal } from "@/components/print/customer-copy";
import { DocumentSkeleton, PrintShell } from "@/components/print/print-page";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { quoteQuery, quotingSetupAtom } from "@/rpc/quote-workflow";
import { printBlockers } from "./print-rules";

export {
  DocumentSkeleton,
  PrintButton,
  PrintShell,
} from "@/components/print/print-page";

/**
 * Pieces shared by the two customer-copy routes (`/quotes/$quoteNo/print` and
 * `/quotes/print?nos=…`): loading the quotes and the quoting context, and the approval gate.
 */

const back = "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm";

export function BackToQuote({
  quoteNo,
  reference,
}: {
  readonly quoteNo: number;
  /** The quote number as shown (CPP0001), once the quote has loaded. */
  readonly reference?: string | undefined;
}) {
  return (
    <Link to="/quotes/$quoteNo" params={{ quoteNo: String(quoteNo) }} className={back}>
      <ArrowLeftIcon className="size-3.5" />
      Quote {reference ?? quoteNo}
    </Link>
  );
}

export const BackToQuotes = () => (
  <Link to="/quotes" className={back}>
    <ArrowLeftIcon className="size-3.5" />
    Quotes
  </Link>
);

export function Blocked({
  reasons,
  children,
}: {
  readonly reasons: ReadonlyArray<string>;
  readonly children?: ReactNode;
}) {
  return (
    <div className="bg-card shadow-card rounded-xl p-5">
      <h2 className="text-sm font-semibold">Not ready for the customer</h2>
      <ul className="text-warning-ink bg-warning-soft mt-3 space-y-1 rounded-md px-3 py-2 text-sm">
        {reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {children && <div className="mt-4 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

interface Loading<A> {
  /** Shown while loading. */
  readonly fallback?: ReactNode;
  readonly children: (loaded: A) => ReactNode;
}

/**
 * Loads the quoting setup and builds the engine's context for today. The customer's copy
 * shows selling prices and is described by the engine, so it needs `prices.view` and the
 * workings (`seesQuoteWorkings`).
 */
function WithQuotingContext(props: Loading<QuotingContext>) {
  const { can } = useAccess();
  if (!can("prices.view") || !seesQuoteWorkings(can)) {
    return (
      <Blocked reasons={[customerCopyRefusal()]}>
        <BackToQuotes />
      </Blocked>
    );
  }
  return <LoadQuotingContext {...props} />;
}

function LoadQuotingContext({ fallback, children }: Loading<QuotingContext>) {
  const setup = useAtomValue(quotingSetupAtom);
  const ctx = useQuotingContext();
  if (AsyncResult.isFailure(setup)) {
    return <Blocked reasons={["Couldn't load the quoting settings. Reload to try again."]} />;
  }
  return ctx ? children(ctx) : fallback;
}

/**
 * The engine's context for today, once the quoting setup has loaded; null until then or when
 * it fails. Only for users who may print customer copies (`useCanPrintQuotes`).
 */
export function useQuotingContext(): QuotingContext | null {
  const setup = useAtomValue(quotingSetupAtom);
  const [today] = useState(todayIso);
  return useMemo(
    () => (AsyncResult.isSuccess(setup) ? makeQuotingContext(setup.value, today) : null),
    [setup, today],
  );
}

/**
 * Loads all quotes in parallel, each with the other parts of the multi-part quote it is in (one
 * copy to the customer), and keeps a stable array reference across re-renders.
 */
export function LoadQuotes({
  nos,
  fallback,
  children,
}: Loading<ReadonlyArray<Quote>> & { readonly nos: ReadonlyArray<number> }) {
  const key = nos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => {
      const load = (n: number) => ({ quoteNo: n, result: get(quoteQuery(n)) });
      const asked = list.map(load);
      const parts = asked.flatMap(({ result }) =>
        AsyncResult.isSuccess(result) ? (result.value.set?.parts ?? []) : [],
      );
      const more = new Set(
        parts.filter((p) => p.status !== "lost" && !list.includes(p.quoteNo)).map((p) => p.quoteNo),
      );
      return [...asked, ...[...more].map(load)];
    });
  }, [key]);
  const results = useAtomValue(atom);
  const failed = results.find((r) => AsyncResult.isFailure(r.result));
  const loading = results.some((r) => AsyncResult.isInitial(r.result));
  const quotes = useMemo(() => {
    if (failed || loading) return null;
    return results.map((r) => (r.result as AsyncResult.Success<Quote, unknown>).value);
  }, [results, failed, loading]);
  if (failed) {
    return (
      <Blocked reasons={[`Quote ${failed.quoteNo} was not found, or couldn't be loaded.`]}>
        <BackToQuotes />
      </Blocked>
    );
  }
  return quotes ? children(quotes) : (fallback ?? <DocumentSkeleton />);
}

/** The customer's copy of the quotes numbered `nos`, or why they can't be on one (`blockers`). */
export function CustomerCopyOf({
  nos,
  children,
  ...shell
}: Omit<ComponentProps<typeof PrintShell>, "children"> & {
  readonly nos: ReadonlyArray<number>;
  readonly children: (
    quotes: ReadonlyArray<Quote>,
    ctx: QuotingContext,
    blockers: ReadonlyArray<string>,
  ) => ReactNode;
}) {
  const loading = (
    <PrintShell {...shell}>
      <DocumentSkeleton />
    </PrintShell>
  );
  return (
    <ClientOnly fallback={loading}>
      <WithQuotingContext fallback={loading}>
        {(ctx) => (
          <LoadQuotes key={nos.join(",")} nos={nos} fallback={loading}>
            {(quotes) => children(quotes, ctx, printBlockers(quotes))}
          </LoadQuotes>
        )}
      </WithQuotingContext>
    </ClientOnly>
  );
}
