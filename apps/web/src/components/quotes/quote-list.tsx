import { useAtomValue } from "@effect/atom-react";
import { QUOTE_LIST_LIMIT, type QuoteFilter, type QuoteSummary } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import type { Row } from "@tanstack/react-table";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalculatorIcon,
  FilePenLineIcon,
  FilesIcon,
  GaugeIcon,
  HourglassIcon,
  PrinterIcon,
  SendIcon,
  TrophyIcon,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { AiUncheckedBadge } from "@/components/app/ai-conversion";
import { Code, EmptyMessage, Panel, StatCard } from "@/components/app/page";
import {
  DataTable,
  DataTableColumnHeader,
  DataTableSkeleton,
  DataTableToolbar,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns, type DataTableFeatures } from "@/components/data-table/features";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableScrollRows } from "@/components/data-table/infinite";
import { quoteCsvColumns } from "@/components/exports/list-columns";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  formatInteger,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { quoteSummaryQuery, quotesQuery } from "@/rpc/quotes";
import {
  ApprovalBadge,
  approvalKey,
  approvalOptions,
  isExpired,
  QuoteStatusBadge,
  quoteStatusOptions,
  quoteTypeOptions,
  quoteTypeTitle,
} from "./editor/badges";
import { formatUnitPrice } from "./price-table";
import { type QuoteTab, quoteTabs } from "./quote-tabs";
import { useQuotingSetup } from "./use-quoting";
import { printBlockers, useCanPrintQuotes } from "./workflow/print-page";

const tabLabel: Record<QuoteTab, string> = {
  all: "All",
  mine: "Mine",
  approval: "Needs my approval",
  ai: "AI, not checked",
  draft: "Drafts",
  sent: "Sent",
  won: "Won",
  lost: "Lost",
};

const tabFilter: Record<QuoteTab, QuoteFilter> = {
  all: {},
  mine: { mine: true },
  approval: { awaitingMyApproval: true },
  ai: { aiUnreviewed: true },
  draft: { status: "draft" },
  sent: { status: "sent" },
  won: { status: "won" },
  lost: { status: "lost" },
};

const tabEmpty: Record<QuoteTab, string> = {
  all: "No quotes yet. Start one: it takes a minute.",
  mine: "You have not started any quotes yet.",
  approval: "Nothing is waiting for your approval.",
  ai: "No quotes converted by AI are waiting to be checked.",
  draft: "No drafts in progress.",
  sent: "No quotes are waiting on a customer.",
  won: "No quotes won yet.",
  lost: "No quotes lost.",
};

const ALL: QuoteFilter = {};
const AWAITING_ME: QuoteFilter = { awaitingMyApproval: true };
const AI_UNCHECKED: QuoteFilter = { aiUnreviewed: true };

/* ------------------------------------------------------------------------------------------ */
/* Columns                                                                                    */
/* ------------------------------------------------------------------------------------------ */

const columnHelper = createDataTableColumns<QuoteSummary>();
type QuoteRow = Row<DataTableFeatures, QuoteSummary>;

const muted = <span className="text-muted-foreground/50">—</span>;

/**
 * The quotes ticked to print together, kept by the list (across its tabs and pages) and read
 * by the tick-box column; null when the user can't print customer copies.
 */
interface PrintPick {
  readonly picked: ReadonlyMap<number, QuoteSummary>;
  readonly toggle: (quote: QuoteSummary, on: boolean) => void;
}

const PrintPickContext = createContext<PrintPick | null>(null);

function PickBox({ quote }: { readonly quote: QuoteSummary }) {
  const pick = useContext(PrintPickContext);
  if (!pick) return null;
  return (
    // The cell swallows clicks so ticking a box never opens the quote.
    // biome-ignore lint/a11y/noStaticElementInteractions: wrapper only stops propagation.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the checkbox inside handles the keyboard.
    <span onClick={(e) => e.stopPropagation()} className="inline-flex">
      <Checkbox
        aria-label={`Pick quote ${quote.reference} to print together`}
        checked={pick.picked.has(quote.quoteNo)}
        onCheckedChange={(v) => pick.toggle(quote, v === true)}
        className="translate-y-0.5"
      />
    </span>
  );
}

const columns = columnHelper.columns([
  columnHelper.display({
    id: "pick",
    header: () => <span className="sr-only">Pick to print together</span>,
    cell: (info) => <PickBox quote={info.row.original} />,
    enableSorting: false,
    enableHiding: false,
    meta: { label: "Print together", cellClassName: "w-10 pr-0" },
  }),
  columnHelper.accessor("reference", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Quote" />,
    cell: (info) => {
      const q = info.row.original;
      return (
        <div className="grid gap-0.5">
          <Code>{info.getValue()}</Code>
          {q.replacedBy !== null ? (
            <span className="text-muted-foreground text-[11px]">Replaced by {q.replacedBy}</span>
          ) : q.versionCount > 1 ? (
            <span className="text-muted-foreground text-[11px]">
              Version {q.versionNo} of {q.versionCount}
            </span>
          ) : null}
        </div>
      );
    },
    // In the order they were raised, whichever customer's letters they start with.
    sortFn: (a: QuoteRow, b: QuoteRow) => a.original.quoteNo - b.original.quoteNo,
    meta: { label: "Quote" },
  }),
  columnHelper.accessor((q) => q.customerName ?? q.customerCode ?? "No customer", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) =>
      info.row.original.customerCode ? (
        <div className="flex max-w-[200px] items-baseline gap-2">
          <span className="truncate font-medium">{info.row.original.customerName}</span>
          <span className="text-muted-foreground font-mono text-[11.5px]">
            {info.row.original.customerCode}
          </span>
        </div>
      ) : (
        <span className="text-muted-foreground">No customer</span>
      ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  columnHelper.accessor(
    (q) => `${q.title} ${q.yourRef} ${q.description} ${quoteTypeTitle(q.quoteType)}`,
    {
      id: "title",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Title" />,
      cell: (info) => {
        const q = info.row.original;
        return (
          <div className="max-w-[320px] min-w-[180px]">
            <div className="truncate font-medium">{q.title || "Untitled"}</div>
            {q.yourRef !== "" && (
              <div className="truncate text-xs">
                <span className="text-muted-foreground">Customer ref</span> {q.yourRef}
              </div>
            )}
            <div className="text-muted-foreground truncate text-xs">
              {quoteTypeTitle(q.quoteType)}
              {q.description ? ` · ${q.description}` : ""}
            </div>
          </div>
        );
      },
      meta: { label: "Title" },
    },
  ),
  columnHelper.accessor("quoteType", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Type" />,
    cell: (info) => (
      <span className="text-muted-foreground whitespace-nowrap">
        {quoteTypeTitle(info.getValue())}
      </span>
    ),
    filterFn: "oneOf",
    meta: { label: "Type", facet: { options: quoteTypeOptions } },
  }),
  columnHelper.accessor((q) => topBreak(q)?.quantity ?? 0, {
    id: "topQty",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Top qty" />,
    cell: (info) => (info.getValue() > 0 ? formatInteger(info.getValue()) : muted),
    meta: { label: "Top qty", align: "right" },
  }),
  columnHelper.accessor((q) => topBreak(q)?.unitPrice ?? 0, {
    id: "unitPrice",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Unit price" />,
    cell: (info) => (info.getValue() > 0 ? formatUnitPrice(info.getValue()) : muted),
    meta: { label: "Unit price", align: "right" },
  }),
  columnHelper.accessor("topTotal", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Total" />,
    cell: (info) => {
      const v = info.getValue();
      return v !== null && v > 0 ? formatMoney(v) : muted;
    },
    meta: { label: "Total", align: "right" },
  }),
  columnHelper.accessor((q) => q.winRatingPct ?? -1, {
    id: "winRating",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Win" />,
    cell: (info) => {
      const q = info.row.original;
      if (q.status !== "draft" && q.status !== "sent") return muted;
      return q.winRatingPct === null ? muted : <span className="tabular">{q.winRatingPct}%</span>;
    },
    meta: { label: "Win chance", align: "right" },
  }),
  columnHelper.accessor("minMarginPct", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Margin" />,
    cell: (info) => <MarginCell value={info.getValue()} />,
    meta: { label: "Margin", align: "right" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const q = info.row.original;
      return (
        <div className="grid justify-items-start gap-0.5">
          <QuoteStatusBadge status={info.getValue()} />
          {q.aiUnreviewed && <AiUncheckedBadge />}
          {q.status === "lost" && q.lostReason && (
            <span className="text-muted-foreground text-[11px]">{q.lostReason}</span>
          )}
        </div>
      );
    },
    filterFn: "oneOf",
    meta: { label: "Status", facet: { options: quoteStatusOptions } },
  }),
  columnHelper.accessor((q) => approvalKey(q) ?? "none", {
    id: "approval",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Approval" />,
    cell: (info) => (
      <ApprovalBadge
        approvalStatus={info.row.original.approvalStatus}
        needsApproval={info.row.original.needsApproval}
      />
    ),
    filterFn: "oneOf",
    meta: { label: "Approval", facet: { options: approvalOptions } },
  }),
  columnHelper.accessor("quoteDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => {
      const q = info.row.original;
      const expired = isExpired(q);
      return (
        <div className="tabular whitespace-nowrap">
          <div className="text-muted-foreground">{formatDate(info.getValue())}</div>
          {(q.status === "draft" || q.status === "sent") && (
            <div
              className={cn(
                "text-xs",
                expired ? "text-warning-ink font-medium" : "text-muted-foreground/70",
              )}
            >
              {expired ? "expired" : "valid to"} {formatDate(q.validUntil)}
            </div>
          )}
        </div>
      );
    },
    meta: { label: "Date" },
  }),
  columnHelper.accessor((q) => q.createdByName ?? q.createdBy ?? "Unknown", {
    id: "author",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Author" />,
    cell: (info) => (
      <span className="text-muted-foreground block max-w-[140px] truncate">{info.getValue()}</span>
    ),
    filterFn: "oneOf",
    meta: { label: "Author", facet: {} },
  }),
]);

/** The break the list shows: the largest quantity. */
const topBreak = (q: QuoteSummary) =>
  q.breaks.reduce<QuoteSummary["breaks"][number] | undefined>(
    (top, b) => (top === undefined || b.quantity > top.quantity ? b : top),
    undefined,
  );

/** A break margin, red when under the approval minimum. */
function MarginCell({ value }: { readonly value: number | null }) {
  const setup = useQuotingSetup();
  if (value === null) return muted;
  const min = AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
  const low = value < 0 || (min > 0 && value < min);
  return (
    <span className={cn("tabular", low && "text-critical-ink font-medium")}>
      {value.toFixed(1)}%
    </span>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* List                                                                                       */
/* ------------------------------------------------------------------------------------------ */

/**
 * The quotes table with its view tabs, search and filters. The top total needs
 * `prices.view` and the margin costs and prices; their columns start hidden without.
 */
export function QuoteList({
  tab,
  onTabChange,
  lostReason,
  onLostReasonChange,
  newQuoteAction,
}: {
  readonly tab: QuoteTab;
  readonly onTabChange: (tab: QuoteTab) => void;
  /** On the Lost tab: only quotes lost for this reason code. */
  readonly lostReason?: string | undefined;
  readonly onLostReasonChange?: (code: string | undefined) => void;
  /** Offered in the empty state. */
  readonly newQuoteAction?: ReactNode;
}) {
  const filter =
    tab === "lost" && lostReason
      ? { ...tabFilter.lost, lostReasonCode: lostReason }
      : tabFilter[tab];
  const result = useAtomValue(quotesQuery(filter));
  const awaiting = useAtomValue(quotesQuery(AWAITING_ME));
  const awaitingCount = AsyncResult.isSuccess(awaiting) ? awaiting.value.length : undefined;
  // The AI tab shows while quotes converted by AI wait for a check (or while it is open).
  const unchecked = useAtomValue(quotesQuery(AI_UNCHECKED));
  const uncheckedCount = AsyncResult.isSuccess(unchecked) ? unchecked.value.length : 0;
  const tabs = quoteTabs.filter((t) => t !== "ai" || uncheckedCount > 0 || tab === "ai");
  const rows = AsyncResult.isSuccess(result) ? result.value : undefined;
  const access = useAccess();
  const seePrices = access.can("prices.view");
  const seeMargins = seePrices && access.can("costs.view");
  const canPrint = useCanPrintQuotes();
  const [picked, setPicked] = useState<ReadonlyMap<number, QuoteSummary>>(() => new Map());
  const pick = useMemo<PrintPick | null>(
    () =>
      canPrint
        ? {
            picked,
            toggle: (quote, on) =>
              setPicked((now) => {
                const next = new Map(now);
                if (on) next.set(quote.quoteNo, quote);
                else next.delete(quote.quoteNo);
                return next;
              }),
          }
        : null,
    [canPrint, picked],
  );
  const table = useDataTable({
    urlState: true,
    data: rows,
    columns,
    getRowId: (r) => String(r.quoteNo),
    initialState: {
      columnVisibility: {
        pick: canPrint,
        quoteType: false,
        author: false,
        unitPrice: seePrices,
        topTotal: seePrices,
        minMarginPct: seeMargins,
      },
    },
  });

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3">
        <Tabs value={tab} onValueChange={(v) => onTabChange(v as QuoteTab)}>
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList className="h-8">
              {tabs.map((t) => (
                <TabsTrigger key={t} value={t} className="px-3 text-[13px]">
                  {tabLabel[t]}
                  {t === "ai" && uncheckedCount > 0 && (
                    <span className="bg-warning-soft text-warning-ink ml-1 rounded-full px-1.5 text-[11px] tabular">
                      {uncheckedCount}
                    </span>
                  )}
                  {t === "approval" && awaitingCount !== undefined && (
                    <span
                      className={cn(
                        "ml-1 rounded-full px-1.5 text-[11px] tabular",
                        awaitingCount > 0
                          ? "bg-warning-soft text-warning-ink"
                          : "text-muted-foreground",
                      )}
                    >
                      {awaitingCount}
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
        {tab === "lost" && (
          <LostReasons selected={lostReason} onSelect={(code) => onLostReasonChange?.(code)} />
        )}
        <DataTableToolbar table={table} searchPlaceholder="Search quotes, customers, refs…">
          <ExportCsvButton table={table} columns={quoteCsvColumns} filename="quotes" />
        </DataTableToolbar>
      </ListHead>
      {canPrint && (
        <PrintTogetherBar picked={[...picked.values()]} onClear={() => setPicked(new Map())} />
      )}
      {AsyncResult.builder(result)
        .onInitial(() => <DataTableSkeleton columns={8} />)
        .onFailure(() => (
          <EmptyMessage
            icon={CalculatorIcon}
            title="Couldn't load the quotes"
            description="The server did not answer. Check your connection and reload the page."
          />
        ))
        .onSuccess(() => (
          <PrintPickContext.Provider value={pick}>
            <DataTable
              table={table}
              getRowLink={(row) => ({
                to: "/quotes/$quoteNo",
                params: { quoteNo: String(row.quoteNo) },
              })}
              emptyState={
                <EmptyMessage
                  icon={CalculatorIcon}
                  title={rows?.length ? "No quotes match" : "No quotes here"}
                  description={
                    rows?.length ? "Try another search or clear the filters." : tabEmpty[tab]
                  }
                  action={!rows?.length && tab === "all" ? newQuoteAction : undefined}
                />
              }
            />
            <DataTableScrollRows table={table} noun="quotes" limit={QUOTE_LIST_LIMIT} />
          </PrintPickContext.Provider>
        ))
        .render()}
    </Panel>
  );
}

/**
 * The quotes ticked on the list: one customer's go on one customer's copy (`/quotes/print`)
 * to print or save as one PDF. Quotes the print rules refuse say why, and can't be printed.
 */
function PrintTogetherBar({
  picked,
  onClear,
}: {
  readonly picked: ReadonlyArray<QuoteSummary>;
  readonly onClear: () => void;
}) {
  if (picked.length === 0) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <FilesIcon className="size-3.5 shrink-0" />
        Tick quotes for one customer to print them together or save them as one PDF.
      </p>
    );
  }
  const blockers = printBlockers(picked);
  const customer = picked[0]?.customerName ?? picked[0]?.customerCode ?? "";
  const nos = [...picked].sort((a, b) => a.quoteNo - b.quoteNo).map((q) => q.quoteNo);
  return (
    <section
      aria-label="Print together"
      className="bg-muted/40 flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 space-y-1 text-sm">
        <div className="font-medium">
          {picked.length === 1 ? "1 quote picked" : `${picked.length} quotes picked`}
          {blockers.length === 0 && customer !== "" && (
            <span className="text-muted-foreground font-normal"> for {customer}</span>
          )}
          <span className="text-muted-foreground font-normal">
            {" "}
            · {picked.map((q) => q.reference).join(", ")}
          </span>
        </div>
        {blockers.length > 0 && (
          <ul className="text-warning-ink space-y-0.5 text-sm" role="alert">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear
        </Button>
        {blockers.length > 0 ? (
          <Button size="sm" disabled>
            <PrinterIcon />
            Print together
          </Button>
        ) : (
          <Button size="sm" asChild>
            <Link to="/quotes/print" search={{ nos: nos.join(",") }}>
              <PrinterIcon />
              Print together
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}

const LOST: QuoteFilter = { status: "lost" };

/** Lost quotes counted by reason; picking one filters the list to it. */
function LostReasons({
  selected,
  onSelect,
}: {
  readonly selected: string | undefined;
  readonly onSelect: (code: string | undefined) => void;
}) {
  const summary = useAtomValue(quoteSummaryQuery(LOST));
  if (!AsyncResult.isSuccess(summary) || summary.value.lostCount === 0) return null;
  const { lostByReason, lostCount } = summary.value;
  const chip = (key: string, label: string, count: number, active: boolean, code?: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(code)}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "hover:bg-muted text-foreground",
      )}
    >
      {label}
      <span className={cn("tabular", active ? "opacity-80" : "text-muted-foreground")}>
        {count}
      </span>
    </button>
  );
  return (
    <nav aria-label="Lost by reason" className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground mr-1 text-xs font-medium">Lost by reason</span>
      {chip("all", "All reasons", lostCount, selected === undefined)}
      {lostByReason.map((r) =>
        r.lostReasonCode === null
          ? null
          : chip(
              r.lostReasonCode,
              r.description,
              r.count,
              selected === r.lostReasonCode,
              r.lostReasonCode,
            ),
      )}
    </nav>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Stat tiles                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** Drafts, quotes waiting on customers, win rate and approvals waiting on me. */
export function QuoteStats() {
  const awaiting = useAtomValue(quotesQuery(AWAITING_ME));
  const summaryResult = useAtomValue(quoteSummaryQuery(ALL));
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : undefined;
  const awaitingRows = AsyncResult.isSuccess(awaiting) ? awaiting.value : undefined;

  // A failed query shows a dash rather than a skeleton that never resolves.
  const failed = AsyncResult.isFailure(summaryResult);
  const awaitingFailed = AsyncResult.isFailure(awaiting);
  const pending = (isFailed: boolean) => (isFailed ? "—" : <ValueSkeleton />);

  const seePrices = useAccess().can("prices.view");
  const sentValue = summary?.sentValue ?? 0;
  const expired = summary?.expiredCount ?? 0;
  const won = summary?.wonCount ?? 0;
  const lost = summary?.lostCount ?? 0;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <StatCard
        label="Drafts in progress"
        icon={FilePenLineIcon}
        value={summary ? formatInteger(summary.draftCount) : pending(failed)}
        footer={summary && <span>not sent yet</span>}
      />
      <StatCard
        label="Waiting on customer"
        icon={SendIcon}
        value={summary ? formatInteger(summary.sentCount) : pending(failed)}
        footer={
          summary && (
            <span>
              {seePrices ? `${formatMoneyCompact(sentValue)} at top quantity` : "sent"}
              {expired > 0 && <span className="text-warning-ink"> · {expired} expired</span>}
            </span>
          )
        }
      />
      {/* Pipeline values are selling values: zero from the server without `prices.view`. */}
      {seePrices && (
        <StatCard
          label="Weighted pipeline"
          icon={GaugeIcon}
          value={
            summary ? (
              <span data-testid="weighted-pipeline">
                {formatMoneyCompact(summary.weightedValue)}
              </span>
            ) : (
              pending(AsyncResult.isFailure(summaryResult))
            )
          }
          footer={
            summary && (
              <span>
                of {formatMoneyCompact(summary.openValue)} open × win chance
                {summary.unratedCount > 0 && (
                  <span className="text-warning-ink"> · {summary.unratedCount} unrated</span>
                )}
              </span>
            )
          }
        />
      )}
      <StatCard
        label="Win rate"
        icon={TrophyIcon}
        value={
          summary ? (won + lost > 0 ? formatPercent(won / (won + lost)) : "—") : pending(failed)
        }
        footer={
          summary && (
            <span>
              {won} won · {lost} lost
            </span>
          )
        }
      />
      <StatCard
        label="Needs my approval"
        icon={HourglassIcon}
        value={
          awaitingRows ? (
            <span className={cn(awaitingRows.length > 0 && "text-warning-ink")}>
              {formatInteger(awaitingRows.length)}
            </span>
          ) : (
            pending(awaitingFailed)
          )
        }
        footer={awaitingRows && <span>submitted and waiting for you</span>}
      />
    </div>
  );
}

function ValueSkeleton() {
  return <Skeleton role="status" aria-busy="true" aria-label="Loading" className="h-7 w-20" />;
}

export function QuoteStatsSkeleton() {
  return (
    <div
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      {["a", "b", "c", "d", "e"].map((k) => (
        <div key={k} className="bg-card shadow-card h-[118px] rounded-xl p-5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="mt-4 h-7 w-20" />
        </div>
      ))}
    </div>
  );
}
