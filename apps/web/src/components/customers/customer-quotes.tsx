import { useAtomValue } from "@effect/atom-react";
import type { QuoteSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalculatorIcon, CircleAlertIcon, PlusIcon, PrinterIcon } from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { AiUncheckedBadge } from "@/components/app/ai-conversion";
import { Code, EmptyMessage, Panel } from "@/components/app/page";
import { RECORD_ROWS, RecordTable, titled } from "@/components/customers/record-table";
import { useDataTable } from "@/components/data-table/data-table";
import { createDataTableColumns } from "@/components/data-table/features";
import { ItemFlags } from "@/components/item-flags";
import {
  ApprovalBadge,
  approvalKey,
  isExpired,
  QuoteStandingBadge,
  quoteTypeTitle,
} from "@/components/quotes/editor/badges";
import {
  MinMarginCell,
  type OpenPrices,
  OpenPricesButton,
  OpenPricesContext,
  otherPriceRows,
  PickBox,
  type PrintPick,
  PrintPickContext,
} from "@/components/quotes/list-cells";
import { minBreak, PriceCount, priceCells, useMinMarginPct } from "@/components/quotes/list-prices";
import { MAX_PRINT_QUOTES } from "@/components/quotes/workflow/print-limit";
import {
  printableAlone,
  printBlockers,
  useCanPrintQuotes,
} from "@/components/quotes/workflow/print-rules";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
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

const dash = <span className="text-muted-foreground/50">—</span>;

const cutShort = (text: string, className: string) =>
  text ? (
    <span data-whole="" className={cn("block truncate", className)} title={text}>
      {text}
    </span>
  ) : (
    dash
  );

/** `held` with `no` in it, or not; the other way round from now when `on` is left out. */
const withNo = (held: ReadonlySet<number>, no: number, on = !held.has(no)) => {
  const next = new Set(held);
  if (on) next.add(no);
  else next.delete(no);
  return next;
};

/** The title, then what the quote worked out (style, size, board), on one line with it. */
function TitleCell({ quote: q }: { readonly quote: QuoteSummary }) {
  const { noun } = useContext(OpenPricesContext);
  const title = q.title || "Untitled";
  return (
    // Its own width doesn't count (`contain`), so it fills the room the other columns leave and is
    // cut short to fit it; `data-whole` keeps it from wrapping, so a quote stays on one line.
    <div
      data-whole=""
      className="flex min-w-40 items-baseline gap-2 [contain:inline-size]"
      title={q.description ? `${title} · ${q.description}` : title}
    >
      <span className="min-w-0 truncate font-medium">{title}</span>
      <PriceCount quote={q} noun={noun} />
      {q.description && (
        <span className="text-muted-foreground min-w-0 shrink-[99] truncate text-xs">
          {q.description}
        </span>
      )}
    </div>
  );
}

const columnHelper = createDataTableColumns<QuoteSummary>();
const columns = columnHelper.columns([
  columnHelper.display({
    id: "open",
    header: () => <span className="sr-only">All prices</span>,
    cell: (info) => <OpenPricesButton quote={info.row.original} />,
    meta: { label: "All prices", cellClassName: "w-8 pr-0" },
  }),
  columnHelper.display({
    id: "pick",
    header: () => <span className="sr-only">Pick to print together</span>,
    cell: (info) => <PickBox quote={info.row.original} />,
    meta: { label: "Print together", cellClassName: "w-10 pr-0" },
  }),
  columnHelper.accessor("quoteNo", {
    ...titled("Quote"),
    cell: (info) => {
      const q = info.row.original;
      return (
        <span className="inline-flex items-center gap-1.5">
          <Code>{q.reference}</Code>
          <ItemFlags ids={q.flagIds} />
          {q.replacedBy !== null && (
            <span className="text-muted-foreground text-[11px]">Replaced by {q.replacedBy}</span>
          )}
        </span>
      );
    },
    sortFn: "basic",
  }),
  columnHelper.accessor("title", {
    ...titled("Title", { cellClassName: "w-full" }),
    cell: (info) => <TitleCell quote={info.row.original} />,
  }),
  columnHelper.accessor("yourRef", {
    id: "yourRef",
    ...titled("Customer ref", { priority: 2 }),
    cell: (info) => cutShort(info.getValue(), "max-w-40"),
  }),
  columnHelper.accessor((q) => quoteTypeTitle(q.quoteType), {
    id: "quoteType",
    ...titled("Type", { priority: 3 }),
    cell: (info) => <span className="text-muted-foreground">{info.getValue()}</span>,
  }),
  columnHelper.accessor((q) => minBreak(q)?.quantity ?? 0, {
    id: "minQty",
    ...titled("Min qty", { align: "right", priority: 0 }),
    cell: (info) => priceCells.quantity(minBreak(info.row.original)),
    sortFn: "basic",
  }),
  columnHelper.accessor((q) => minBreak(q)?.unitPrice ?? 0, {
    id: "unitPrice",
    ...titled("Unit price", { align: "right", priority: 0 }),
    cell: (info) => priceCells.unitPrice(minBreak(info.row.original)),
    sortFn: "basic",
  }),
  columnHelper.accessor((q) => minBreak(q)?.marginPct ?? 0, {
    id: "margin",
    ...titled("Margin", { align: "right", priority: 1 }),
    cell: (info) => <MinMarginCell quote={info.row.original} />,
    sortFn: "basic",
  }),
  columnHelper.accessor((q) => minBreak(q)?.total ?? 0, {
    id: "total",
    ...titled("Total", { align: "right", priority: 0 }),
    cell: (info) => priceCells.total(minBreak(info.row.original)),
    sortFn: "basic",
  }),
  columnHelper.accessor("status", {
    ...titled("Status"),
    cell: (info) => {
      const q = info.row.original;
      return (
        <span className="flex flex-wrap items-center gap-x-1.5">
          <QuoteStandingBadge quote={q} />
          {q.aiUnreviewed && <AiUncheckedBadge />}
          {q.status === "lost" && q.lostReason && (
            <span className="text-muted-foreground text-xs">{q.lostReason}</span>
          )}
        </span>
      );
    },
  }),
  columnHelper.accessor((q) => approvalKey(q) ?? "", {
    id: "approval",
    ...titled("Approval", { priority: 1 }),
    cell: (info) => <ApprovalBadge quote={info.row.original} />,
  }),
  columnHelper.accessor("quoteDate", {
    ...titled("Date", { priority: 1 }),
    cell: (info) => <span className="tabular">{formatDate(info.getValue())}</span>,
  }),
  // Only an open quote runs out.
  columnHelper.accessor((q) => (isOpen(q) ? q.validUntil : ""), {
    id: "validUntil",
    ...titled("Valid to", { priority: 2 }),
    cell: (info) => {
      const until = info.getValue();
      if (!until) return dash;
      const expired = isExpired(info.row.original);
      return (
        <span
          className={cn(
            "tabular",
            expired ? "text-warning-ink font-medium" : "text-muted-foreground",
          )}
          title={expired ? "Expired" : undefined}
        >
          {formatDate(until)}
        </span>
      );
    },
  }),
  columnHelper.accessor((q) => q.createdByName ?? q.createdBy ?? "", {
    id: "author",
    ...titled("Author", { priority: 3 }),
    cell: (info) => cutShort(info.getValue(), "text-muted-foreground max-w-32"),
  }),
]);

/**
 * The customer's quotes, newest first, on the customer record: one line each, with the price at
 * its smallest quantity as in the quotes list, and the others under it when it is opened. For
 * staff who print customer copies, each can be ticked (the open ones that can go to the customer start ticked) and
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
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the quotes"
          description={describeCause(cause)}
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
  const seeMargins = seePrices && access.can("margins.view");
  const rows = useMemo(() => [...quotes].sort((a, b) => b.quoteNo - a.quoteNo), [quotes]);
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => startPicked(rows));
  const chosen = rows.filter((q) => picked.has(q.quoteNo));
  const blockers = printBlockers(chosen);
  const pick = useMemo<PrintPick | null>(
    () =>
      canPrint
        ? {
            picked: new Map(rows.filter((q) => picked.has(q.quoteNo)).map((q) => [q.quoteNo, q])),
            toggle: ({ quoteNo }, on) => setPicked((now) => withNo(now, quoteNo, on)),
          }
        : null,
    [canPrint, rows, picked],
  );
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const minMarginPct = useMinMarginPct();
  const openPrices = useMemo<OpenPrices>(
    () => ({
      isOpen: (quoteNo) => opened.has(quoteNo),
      toggle: (quoteNo) => setOpened((now) => withNo(now, quoteNo)),
      noun: seePrices ? "prices" : "quantities",
      minMarginPct,
    }),
    [opened, seePrices, minMarginPct],
  );
  // A column nobody has filled in on any of these quotes only takes room from the titles.
  const shownColumns = useMemo(() => {
    const referred = rows.some((q) => q.yourRef);
    const approved = rows.some((q) => approvalKey(q) !== null);
    return columns.filter(
      ({ id }) => (referred || id !== "yourRef") && (approved || id !== "approval"),
    );
  }, [rows]);
  const table = useDataTable({
    data: rows,
    columns: shownColumns,
    pageSize: RECORD_ROWS,
    getRowId: (q) => String(q.quoteNo),
    initialState: {
      columnVisibility: {
        pick: canPrint,
        unitPrice: seePrices,
        total: seePrices,
        margin: seeMargins,
      },
    },
  });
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
      <PrintPickContext.Provider value={pick}>
        <OpenPricesContext.Provider value={openPrices}>
          <RecordTable
            table={table}
            noun="quotes"
            linkColumn="quoteNo"
            getRowLink={(q) => ({
              to: "/quotes/$quoteNo",
              params: { quoteNo: String(q.quoteNo) },
            })}
            subRows={(q) => (opened.has(q.quoteNo) ? otherPriceRows(q, minMarginPct) : [])}
          />
        </OpenPricesContext.Provider>
      </PrintPickContext.Provider>
    </Panel>
  );
}
