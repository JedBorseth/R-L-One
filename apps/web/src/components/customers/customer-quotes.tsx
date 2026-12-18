import { useAtomValue } from "@effect/atom-react";
import type { QuoteSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalculatorIcon, CircleAlertIcon, PlusIcon, PrinterIcon } from "lucide-react";
import { useState } from "react";
import { Code, EmptyMessage, Panel } from "@/components/app/page";
import { ApprovalBadge, QuoteStatusBadge } from "@/components/quotes/editor/badges";
import { minBreak, PriceCount, priceCells } from "@/components/quotes/list-prices";
import {
  MAX_PRINT_QUOTES,
  printableAlone,
  printBlockers,
  useCanPrintQuotes,
} from "@/components/quotes/workflow/print-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { customerQuotesQuery } from "@/rpc/quote-workflow";

/** Open quotes: drafts and quotes sent and not yet won or lost. */
const isOpen = (q: QuoteSummary) => q.status === "draft" || q.status === "sent";

/** Ticked to start with: the open quotes that can go to the customer. */
const startPicked = (quotes: ReadonlyArray<QuoteSummary>) =>
  new Set(
    quotes
      .filter((q) => isOpen(q) && printableAlone(q))
      .slice(0, MAX_PRINT_QUOTES)
      .map((q) => q.quoteNo),
  );

/**
 * The customer's quotes, newest first, on the customer record, each with the price at its
 * smallest quantity as in the quotes list. For staff who print customer
 * copies, each can be ticked (the open ones that can go to the customer start ticked) and
 * **Print together** puts the ticked quotes on one customer's copy (`/quotes/print`).
 */
export function CustomerQuotes({ code }: { readonly code: string }) {
  const result = useAtomValue(customerQuotesQuery(code));
  return AsyncResult.builder(result)
    .onInitial(() => (
      <Panel>
        <Skeleton className="h-40" />
      </Panel>
    ))
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the quotes"
          description="Check your connection and reload the page."
        />
      </Panel>
    ))
    .onSuccess((quotes) => <QuotesContent code={code} quotes={quotes} />)
    .render();
}

function QuotesContent({
  code,
  quotes,
}: {
  readonly code: string;
  readonly quotes: ReadonlyArray<QuoteSummary>;
}) {
  const access = useAccess();
  const canPrint = useCanPrintQuotes();
  const seePrices = access.can("prices.view");
  const rows = [...quotes].sort((a, b) => b.quoteNo - a.quoteNo);
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => startPicked(rows));
  const chosen = rows.filter((q) => picked.has(q.quoteNo));
  const blockers = printBlockers(chosen);
  const newQuote = access.canCall("createQuote") && (
    <Button size="sm" variant="outline" asChild>
      <Link to="/quotes/new" search={{ customer: code }}>
        <PlusIcon />
        New quote
      </Link>
    </Button>
  );

  if (rows.length === 0) {
    return (
      <Panel>
        <EmptyMessage
          icon={CalculatorIcon}
          title="No quotes yet"
          description="Quotes for this account will show here."
          action={newQuote || undefined}
        />
      </Panel>
    );
  }

  const toggle = (quoteNo: number, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now);
      if (on) next.add(quoteNo);
      else next.delete(quoteNo);
      return next;
    });
  const nos = [...chosen].sort((a, b) => a.quoteNo - b.quoteNo).map((q) => q.quoteNo);
  const openCount = rows.filter(isOpen).length;

  return (
    <Panel
      title="Quotes"
      description={`${rows.length} on file, ${openCount} open${canPrint ? ". Tick the ones to send and print them together, or save them as one PDF." : ""}`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {newQuote}
          {canPrint &&
            (chosen.length > 0 && blockers.length === 0 ? (
              <Button size="sm" asChild>
                <Link to="/quotes/print" search={{ nos: nos.join(",") }}>
                  <PrinterIcon />
                  Print {chosen.length === 1 ? "1 quote" : `${chosen.length} quotes`} together
                </Link>
              </Button>
            ) : (
              <Button size="sm" disabled>
                <PrinterIcon />
                Print quotes together
              </Button>
            ))}
        </div>
      }
      contentClassName="space-y-3"
    >
      {canPrint && blockers.length > 0 && (
        <ul
          role="alert"
          className="text-warning-ink bg-warning-soft space-y-0.5 rounded-md px-3 py-2 text-sm"
        >
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground border-b text-left text-xs">
              {canPrint && (
                <th className="w-8 py-2 pr-2 font-medium">
                  <span className="sr-only">Print together</span>
                </th>
              )}
              <th className="py-2 pr-3 font-medium">Quote</th>
              <th className="py-2 pr-3 font-medium">Title</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 font-medium">Date</th>
              <th className="py-2 pr-3 text-right font-medium whitespace-nowrap">Min qty</th>
              {seePrices && (
                <>
                  <th className="py-2 pr-3 text-right font-medium whitespace-nowrap">Unit price</th>
                  <th className="py-2 text-right font-medium">Total</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => (
              <tr key={q.quoteNo} className="border-b last:border-b-0">
                {canPrint && (
                  <td className="py-2 pr-2">
                    <Checkbox
                      aria-label={`Pick quote ${q.reference} to print together`}
                      checked={picked.has(q.quoteNo)}
                      onCheckedChange={(v) => toggle(q.quoteNo, v === true)}
                      className="translate-y-0.5"
                    />
                  </td>
                )}
                <td className="py-2 pr-3 whitespace-nowrap">
                  <Link
                    to="/quotes/$quoteNo"
                    params={{ quoteNo: String(q.quoteNo) }}
                    className="hover:underline"
                  >
                    <Code>{q.reference}</Code>
                  </Link>
                </td>
                {/* Takes the room the other columns leave, and shortens the title to fit it. */}
                <td className="w-full max-w-0 min-w-24 py-2 pr-3">
                  <div className="flex max-w-72 items-baseline gap-1.5">
                    <span className="min-w-0 truncate font-medium">{q.title || "Untitled"}</span>
                    <PriceCount quote={q} noun={seePrices ? "prices" : "quantities"} />
                  </div>
                  {q.description && (
                    <div className="text-muted-foreground max-w-72 truncate text-xs">
                      {q.description}
                    </div>
                  )}
                </td>
                <td className="py-2 pr-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <QuoteStatusBadge status={q.status} />
                    <ApprovalBadge
                      approvalStatus={q.approvalStatus}
                      needsApproval={q.needsApproval}
                    />
                  </div>
                </td>
                <td className="text-muted-foreground py-2 pr-3 whitespace-nowrap tabular-nums">
                  {formatDate(q.quoteDate)}
                </td>
                <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                  {priceCells.quantity(minBreak(q))}
                </td>
                {seePrices && (
                  <>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">
                      {priceCells.unitPrice(minBreak(q))}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap tabular-nums">
                      {priceCells.total(minBreak(q))}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
