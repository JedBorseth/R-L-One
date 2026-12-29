import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type Quote, type QuoteSummary, seesQuoteWorkings } from "@rl-one/domain";
import { makeQuotingContext, type QuotingContext } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, SendIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { DocumentSkeleton } from "@/components/print/print-page";
import { MAX_PRINT_QUOTES } from "@/components/quotes/workflow/print-limit";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import {
  quoteQuery,
  quoteWorkflowKeys,
  quotingSetupAtom,
  setQuoteStatusAtom,
} from "@/rpc/quote-workflow";

export {
  DocumentSkeleton,
  PrintButton,
  PrintShell,
  PrintStyles,
} from "@/components/print/print-page";

/**
 * Pieces shared by the two customer-copy routes (`/quotes/$quoteNo/print` and
 * `/quotes/print?nos=…`): print CSS that hides the app chrome, loading the quotes and the
 * quoting context, the approval gate and the toolbar. OWNER: quote workflow web agent.
 */

export function BackToQuote({
  quoteNo,
  reference,
}: {
  readonly quoteNo: number;
  /** The quote number as shown (CPP0001), once the quote has loaded. */
  readonly reference?: string | undefined;
}) {
  return (
    <Link
      to="/quotes/$quoteNo"
      params={{ quoteNo: String(quoteNo) }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Quote {reference ?? quoteNo}
    </Link>
  );
}

export function BackToQuotes() {
  return (
    <Link
      to="/quotes"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Quotes
    </Link>
  );
}

/** Marks the draft quotes on the document sent (as rl-erp does when the PDF is saved). */
export function MarkSentButton({ quotes }: { readonly quotes: ReadonlyArray<Quote> }) {
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const canMark = useAccess().canCall("setQuoteStatus");
  const drafts = quotes.filter((q) => q.status === "draft" && !q.needsApproval);
  if (!canMark || drafts.length === 0) return null;

  const go = async () => {
    setPending(true);
    const failed: Array<string> = [];
    for (const q of drafts) {
      const exit = await setStatus({
        payload: { quoteNo: q.quoteNo, status: "sent" },
        reactivityKeys: quoteWorkflowKeys(q.quoteNo),
      });
      if (Exit.isFailure(exit)) failed.push(`${q.reference}: ${describeExit(exit)}`);
    }
    setPending(false);
    if (failed.length === 0) {
      toast.success(
        drafts.length === 1
          ? `Quote ${drafts[0]?.reference} marked sent`
          : `${drafts.length} quotes marked sent`,
      );
    } else {
      toast.error("Couldn't mark every quote sent", { description: failed.join("\n") });
    }
  };

  return (
    <Button variant="outline" onClick={() => void go()} disabled={pending}>
      <SendIcon />
      {pending ? "Marking…" : drafts.length === 1 ? "Mark sent" : `Mark ${drafts.length} sent`}
    </Button>
  );
}

/** Longest name a copy of several quotes gets before it falls back to the quote numbers. */
const MAX_FILE_NAME = 150;

/**
 * What Save as PDF names a customer copy: the quote number and its title ("CPP1001 - Duck
 * Box"), or the quote number alone when it has no title. A copy of several quotes names each
 * of them the same way ("CPP1001 - Duck Box, CPP1002 - Goose Box"), or only their numbers
 * when that would make too long a file name. Never the customer's name or their ref.
 */
export function quoteFileName(
  quotes: ReadonlyArray<Pick<Quote, "reference" | "title">>,
): string | undefined {
  const clean = (text: string | undefined) => text?.replace(/\s+/g, " ").trim() ?? "";
  const named = quotes
    .map((q) => [clean(q.reference), clean(q.title)].filter((part) => part !== "").join(" - "))
    .filter((name) => name !== "");
  const full = named.join(", ");
  const name =
    full.length <= MAX_FILE_NAME
      ? full
      : quotes
          .map((q) => clean(q.reference))
          .filter((ref) => ref !== "")
          .join(", ");
  return name === "" ? undefined : name;
}

export { MAX_PRINT_QUOTES };

/** What the print rules read from a quote (a full quote or a list row). */
export type PrintableQuote = Pick<
  QuoteSummary,
  "reference" | "customerCode" | "customerName" | "needsApproval" | "aiUnreviewed"
>;

/**
 * Why these quotes can't go on one customer's copy yet; empty when they can. The same rules
 * gate the print pages, ticking quotes on the quotes list and the customer's Quotes tab.
 */
export function printBlockers(quotes: ReadonlyArray<PrintableQuote>): ReadonlyArray<string> {
  const out: Array<string> = [];
  const refs = (qs: ReadonlyArray<PrintableQuote>) => qs.map((q) => q.reference).join(", ");
  const unapproved = quotes.filter((q) => q.needsApproval);
  if (unapproved.length > 0) {
    out.push(
      unapproved.length === 1
        ? `Quote ${unapproved[0]?.reference} needs approval before it goes to the customer. Submit it for approval first.`
        : `Quotes ${refs(unapproved)} need approval before they go to the customer.`,
    );
  }
  const unchecked = quotes.filter((q) => q.aiUnreviewed);
  if (unchecked.length > 0) {
    out.push(
      unchecked.length === 1
        ? `Quote ${unchecked[0]?.reference} was converted by AI and nobody has checked it yet. Open it and mark it checked first.`
        : `Quotes ${refs(unchecked)} were converted by AI and nobody has checked them yet.`,
    );
  }
  const customers = new Map<string, string>();
  for (const q of quotes) {
    if (q.customerCode !== null) customers.set(q.customerCode, q.customerName ?? q.customerCode);
  }
  if (customers.size > 1) {
    out.push(
      `One document is for one customer, and these quotes are for ${customers.size} different customers (${[
        ...customers.values(),
      ].join(", ")}). Pick quotes for one customer.`,
    );
  }
  const noCustomer = quotes.filter((q) => q.customerCode === null);
  if (noCustomer.length > 0) {
    out.push(
      noCustomer.length === 1
        ? `Quote ${noCustomer[0]?.reference} has no customer: pick the customer on the quote before printing it for them.`
        : `Quotes ${refs(noCustomer)} have no customer: pick the customer on each quote first.`,
    );
  }
  if (quotes.length > MAX_PRINT_QUOTES) {
    out.push(`One document holds at most ${MAX_PRINT_QUOTES} quotes.`);
  }
  return out;
}

/** Whether a quote can be put on a customer's copy with others: the print rules allow it. */
export const printableAlone = (q: PrintableQuote) => printBlockers([q]).length === 0;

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

/** Whether the signed-in user may print customer copies (see `WithQuotingContext`). */
export function useCanPrintQuotes(): boolean {
  const { can } = useAccess();
  return can("prices.view") && seesQuoteWorkings(can);
}

/**
 * Loads the quoting setup and builds the engine's context for today. The customer's copy
 * shows selling prices and is described by the engine, so it needs `prices.view` and the
 * workings (`seesQuoteWorkings`).
 */
export function WithQuotingContext(props: {
  readonly fallback?: ReactNode;
  readonly children: (ctx: QuotingContext) => ReactNode;
}) {
  const { can } = useAccess();
  if (!can("prices.view") || !seesQuoteWorkings(can)) {
    return (
      <Blocked reasons={["Your role can't print customer copies: they show selling prices."]}>
        <BackToQuotes />
      </Blocked>
    );
  }
  return <LoadQuotingContext {...props} />;
}

function LoadQuotingContext({
  fallback,
  children,
}: {
  /** Shown while loading and when it fails (with the failure under it). */
  readonly fallback?: ReactNode;
  readonly children: (ctx: QuotingContext) => ReactNode;
}) {
  const setup = useAtomValue(quotingSetupAtom);
  const ctx = useQuotingContext();
  if (AsyncResult.isFailure(setup)) {
    return <Blocked reasons={["Couldn't load the quoting settings. Reload to try again."]} />;
  }
  if (!ctx) return fallback ?? <DocumentSkeleton />;
  return <>{children(ctx)}</>;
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

/** Loads all quotes in parallel and keeps a stable array reference across re-renders. */
export function LoadQuotes({
  nos,
  fallback,
  children,
}: {
  readonly nos: ReadonlyArray<number>;
  /** Shown while loading. */
  readonly fallback?: ReactNode;
  readonly children: (quotes: ReadonlyArray<Quote>) => ReactNode;
}) {
  const key = nos.join(",");
  const atom = useMemo(() => {
    const list = key === "" ? [] : key.split(",").map(Number);
    return Atom.readable((get) => list.map((n) => ({ quoteNo: n, result: get(quoteQuery(n)) })));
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
  if (!quotes) return fallback ?? <DocumentSkeleton />;
  return <>{children(quotes)}</>;
}
