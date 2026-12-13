import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { makeQuotingContext, type QuotingContext } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, PrinterIcon, SendIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { todayIso } from "@/lib/format";
import {
  quoteQuery,
  quoteWorkflowKeys,
  quotingSetupAtom,
  setQuoteStatusAtom,
} from "@/rpc/quote-workflow";

/**
 * Pieces shared by the two customer-copy routes (`/quotes/$quoteNo/print` and
 * `/quotes/print?nos=…`): print CSS that hides the app chrome, loading the quotes and the
 * quoting context, the approval gate and the toolbar. OWNER: quote workflow web agent.
 */

/**
 * Print CSS: hide the sidebar, top bar and toasts, drop the floating panel's margins and
 * shadow, and print on white with the light tokens even when the screen is in dark mode.
 */
const PRINT_CSS = `
@media print {
  @page { size: letter; margin: 0.5in; }
  :root, .dark {
    color-scheme: light;
    --background: oklch(1 0 0);
    --foreground: oklch(0.205 0.008 60);
    --card: oklch(1 0 0);
    --card-foreground: oklch(0.205 0.008 60);
    --muted: oklch(0.965 0.004 75);
    --muted-foreground: oklch(0.45 0.01 60);
    --border: oklch(0.85 0.005 75);
    --brand: oklch(0.66 0.15 55);
    --brand-foreground: oklch(0.99 0.01 75);
  }
  html, body { background: #fff !important; }
  [data-slot="sidebar"], [data-slot="sidebar-gap"], [data-slot="sidebar-container"],
  [data-slot="sidebar-inset"] > header, [data-sonner-toaster] { display: none !important; }
  [data-slot="sidebar-wrapper"] { display: block !important; min-height: 0 !important; background: #fff !important; }
  [data-slot="sidebar-inset"] { margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
  .quote-document { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;

export function PrintStyles() {
  return <style>{PRINT_CSS}</style>;
}

/** The page around a customer copy: a toolbar (screen only) and the document. */
export function PrintShell({
  title,
  back,
  actions,
  children,
}: {
  readonly title: ReactNode;
  readonly back: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-4 px-4 py-6 sm:px-6 lg:py-8 print:max-w-none print:p-0">
      <PrintStyles />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <div className="min-w-0 space-y-1">
          {back}
          <h1 className="truncate text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function BackToQuote({ quoteNo }: { readonly quoteNo: number }) {
  return (
    <Link
      to="/quotes/$quoteNo"
      params={{ quoteNo: String(quoteNo) }}
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Quote {quoteNo}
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

export function PrintButton({ disabled }: { readonly disabled?: boolean }) {
  return (
    <Button onClick={() => window.print()} disabled={disabled}>
      <PrinterIcon />
      Print
    </Button>
  );
}

/** Marks the draft quotes on the document sent (as rl-erp does when the PDF is saved). */
export function MarkSentButton({ quotes }: { readonly quotes: ReadonlyArray<Quote> }) {
  const setStatus = useAtomSet(setQuoteStatusAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const drafts = quotes.filter((q) => q.status === "draft" && !q.needsApproval);
  if (drafts.length === 0) return null;

  const go = async () => {
    setPending(true);
    const failed: Array<string> = [];
    for (const q of drafts) {
      const exit = await setStatus({
        payload: { quoteNo: q.quoteNo, status: "sent" },
        reactivityKeys: quoteWorkflowKeys(q.quoteNo),
      });
      if (Exit.isFailure(exit)) failed.push(`${q.quoteNo}: ${describeExit(exit)}`);
    }
    setPending(false);
    if (failed.length === 0) {
      toast.success(
        drafts.length === 1
          ? `Quote ${drafts[0]?.quoteNo} marked sent`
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

/** Why these quotes can't go to the customer yet, or null when they can. */
export function printBlockers(quotes: ReadonlyArray<Quote>): ReadonlyArray<string> {
  const out: Array<string> = [];
  const unapproved = quotes.filter((q) => q.needsApproval);
  if (unapproved.length > 0) {
    out.push(
      unapproved.length === 1
        ? `Quote ${unapproved[0]?.quoteNo} needs approval before it goes to the customer. Submit it for approval first.`
        : `Quotes ${unapproved.map((q) => q.quoteNo).join(", ")} need approval before they go to the customer.`,
    );
  }
  const customers = new Set(quotes.map((q) => q.customerCode ?? ""));
  if (customers.size > 1) {
    out.push("One document is for one customer: these quotes are for different customers.");
  }
  if (quotes.length > 0 && quotes.every((q) => q.customerCode === null)) {
    out.push("Pick the customer on the quote before printing it for them.");
  }
  return out;
}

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

export function DocumentSkeleton() {
  return (
    <div className="bg-card shadow-card mx-auto w-full max-w-[8.5in] space-y-4 rounded-xl p-5 sm:p-10">
      <div className="flex justify-between">
        <Skeleton className="h-11 w-48" />
        <Skeleton className="h-11 w-36" />
      </div>
      <Skeleton className="h-16 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-20 w-full opacity-60" />
    </div>
  );
}

/** Loads the quoting setup and builds the engine's context for today. */
export function WithQuotingContext({
  fallback,
  children,
}: {
  /** Shown while loading and when it fails (with the failure under it). */
  readonly fallback?: ReactNode;
  readonly children: (ctx: QuotingContext) => ReactNode;
}) {
  const setup = useAtomValue(quotingSetupAtom);
  const [today] = useState(todayIso);
  const ctx = useMemo(
    () => (AsyncResult.isSuccess(setup) ? makeQuotingContext(setup.value, today) : null),
    [setup, today],
  );
  if (AsyncResult.isFailure(setup)) {
    return <Blocked reasons={["Couldn't load the quoting settings. Reload to try again."]} />;
  }
  if (!ctx) return fallback ?? <DocumentSkeleton />;
  return <>{children(ctx)}</>;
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
