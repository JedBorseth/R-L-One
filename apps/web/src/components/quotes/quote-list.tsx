import { useAtomValue } from "@effect/atom-react";
import {
  type QuoteApprovalState,
  type QuoteFilter,
  type QuoteSort,
  type QuoteStatus,
  type QuoteSummary,
  type QuoteTypeId,
  quoteSorts,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalculatorIcon,
  FilePenLineIcon,
  FilesIcon,
  GaugeIcon,
  HourglassIcon,
  MinusIcon,
  PlusIcon,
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
  type SubRow,
  useDataTable,
} from "@/components/data-table/data-table";
import { ExportCsvButton } from "@/components/data-table/export-csv-button";
import { createDataTableColumns, type FacetOption } from "@/components/data-table/features";
import { ListHead } from "@/components/data-table/frozen";
import { DataTableLoadMore, useServerListQuery } from "@/components/data-table/infinite";
import { quoteCsvColumns } from "@/components/exports/list-columns";
import { ItemFlags } from "@/components/item-flags";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, formatInteger, formatMoneyCompact, formatPercent } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { cn } from "@/lib/utils";
import { quoteFilterOptionsAtom, quoteListPaging, quoteSummaryQuery } from "@/rpc/quotes";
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
import {
  LowMarginFlag,
  minBreak,
  otherBreaks,
  PriceCount,
  priceCells,
  useMinMarginPct,
} from "./list-prices";
import { type QuoteTab, quoteTabs } from "./quote-tabs";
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
  // What AI read waits on its own tab until someone checks it: it is nobody's draft yet.
  draft: { status: "draft", aiUnreviewed: false },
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

/* ------------------------------------------------------------------------------------------ */
/* Columns                                                                                    */
/* ------------------------------------------------------------------------------------------ */

const columnHelper = createDataTableColumns<QuoteSummary>();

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

/** Which quotes are open to show all their prices, read by the + column and the title. */
interface OpenPrices {
  readonly isOpen: (quoteNo: number) => boolean;
  readonly toggle: (quoteNo: number) => void;
  /** Staff who can't see prices see the quantities alone. */
  readonly noun: "prices" | "quantities";
  readonly minMarginPct: number;
}

const OpenPricesContext = createContext<OpenPrices>({
  isOpen: () => false,
  toggle: () => {},
  noun: "prices",
  minMarginPct: 0,
});

/** The + or − at the start of a quote with more than one price. A button, so the row ignores it. */
function OpenPricesButton({ quote }: { readonly quote: QuoteSummary }) {
  const { isOpen, toggle, noun } = useContext(OpenPricesContext);
  if (quote.breaks.length < 2) return null;
  const open = isOpen(quote.quoteNo);
  return (
    <Button
      variant="outline"
      size="icon"
      aria-expanded={open}
      aria-label={`All ${noun} for ${quote.reference}`}
      onClick={() => toggle(quote.quoteNo)}
      className="relative size-5 rounded-[5px] shadow-none after:absolute after:-inset-2 [&_svg]:size-3"
    >
      {open ? <MinusIcon /> : <PlusIcon />}
    </Button>
  );
}

function TitleCell({ quote: q }: { readonly quote: QuoteSummary }) {
  const { isOpen, noun, minMarginPct } = useContext(OpenPricesContext);
  return (
    <div className="max-w-[260px] min-w-[180px]">
      <div className="flex items-baseline gap-1.5">
        <span className="truncate font-medium">{q.title || "Untitled"}</span>
        <PriceCount quote={q} noun={noun} />
      </div>
      {/* Compact rows keep to one line unless there is something to say under the title. */}
      <div className="text-xs font-normal compact:flex compact:gap-2">
        {q.yourRef !== "" && (
          <div className="truncate">
            <span className="text-muted-foreground">Customer ref</span> {q.yourRef}
          </div>
        )}
        <div className="flex items-baseline gap-2">
          {!isOpen(q.quoteNo) && <LowMarginFlag quote={q} minMarginPct={minMarginPct} />}
          <span className="text-muted-foreground truncate compact:hidden">
            {quoteTypeTitle(q.quoteType)}
            {q.description ? ` · ${q.description}` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}

function MinMarginCell({ quote }: { readonly quote: QuoteSummary }) {
  return priceCells.margin(minBreak(quote), useContext(OpenPricesContext).minMarginPct);
}

const columns = columnHelper.columns([
  columnHelper.display({
    id: "open",
    header: () => <span className="sr-only">All prices</span>,
    cell: (info) => <OpenPricesButton quote={info.row.original} />,
    enableSorting: false,
    enableHiding: false,
    meta: { label: "All prices", cellClassName: "w-8 pr-0" },
  }),
  columnHelper.display({
    id: "pick",
    header: () => <span className="sr-only">Pick to print together</span>,
    cell: (info) => <PickBox quote={info.row.original} />,
    enableSorting: false,
    enableHiding: false,
    meta: { priority: 3, label: "Print together", cellClassName: "w-10 pr-0" },
  }),
  columnHelper.accessor("reference", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Quote" />,
    cell: (info) => {
      const q = info.row.original;
      return (
        <div className="grid gap-0.5">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Code>{info.getValue()}</Code>
            <ItemFlags ids={q.flagIds} />
          </span>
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
    meta: { label: "Quote" },
  }),
  columnHelper.accessor((q) => q.customerName ?? q.customerCode ?? "No customer", {
    id: "customer",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer" />,
    cell: (info) =>
      info.row.original.customerCode ? (
        <div className="max-w-[170px]" title={info.row.original.customerCode}>
          <div className="truncate font-medium">{info.row.original.customerName}</div>
          <div className="text-muted-foreground font-mono text-[11.5px] font-normal compact:hidden">
            {info.row.original.customerCode}
          </div>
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
      cell: (info) => <TitleCell quote={info.row.original} />,
      meta: { wrap: true, label: "Title" },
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
    meta: { priority: 2, label: "Type", facet: { options: quoteTypeOptions } },
  }),
  // The price at the smallest quantity: one price, read across. The others are under it.
  columnHelper.accessor((q) => minBreak(q)?.quantity ?? 0, {
    id: "minQty",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Min qty" />,
    cell: (info) => priceCells.quantity(minBreak(info.row.original)),
    meta: { label: "Min qty", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.unitPrice ?? 0, {
    id: "unitPrice",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Unit price" />,
    cell: (info) => priceCells.unitPrice(minBreak(info.row.original)),
    meta: { label: "Unit price", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.marginPct ?? 0, {
    id: "margin",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Margin" />,
    cell: (info) => <MinMarginCell quote={info.row.original} />,
    meta: { label: "Margin", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.total ?? 0, {
    id: "total",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Total" />,
    cell: (info) => priceCells.total(minBreak(info.row.original)),
    meta: { priority: 1, label: "Total", align: "right" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const q = info.row.original;
      return (
        <div className="grid justify-items-start gap-0.5">
          <QuoteStatusBadge status={info.getValue()} />
          {/* Where it stands with the approvers, while that decides whether it can go out. */}
          {(q.status === "draft" || q.status === "sent") &&
            approvalKey(q) !== null &&
            !info.table.getColumn("approval")?.getIsVisible() && (
              <ApprovalBadge approvalStatus={q.approvalStatus} needsApproval={q.needsApproval} />
            )}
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
    meta: { priority: 2, label: "Approval", facet: { options: approvalOptions } },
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
                expired
                  ? "text-warning-ink font-medium"
                  : "text-muted-foreground/70 compact:hidden",
              )}
            >
              {expired ? "expired" : "valid to"} {formatDate(q.validUntil)}
            </div>
          )}
        </div>
      );
    },
    meta: { priority: 1, label: "Date" },
  }),
  columnHelper.accessor((q) => q.winRatingPct ?? -1, {
    id: "winRating",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Win" />,
    cell: (info) => {
      const q = info.row.original;
      if (q.status !== "draft" && q.status !== "sent") return muted;
      return q.winRatingPct === null ? muted : <span className="tabular">{q.winRatingPct}%</span>;
    },
    meta: { priority: 3, label: "Win chance", align: "right" },
  }),
  columnHelper.accessor((q) => q.createdByName ?? q.createdBy ?? "Unknown", {
    id: "author",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Author" />,
    cell: (info) => (
      <span className="text-muted-foreground block max-w-[140px] truncate">{info.getValue()}</span>
    ),
    filterFn: "oneOf",
    meta: { priority: 3, label: "Author", facet: {} },
  }),
]);

/** The columns with the names on the server as their filter choices. */
const columnsWith = (facets: {
  readonly customer: ReadonlyArray<FacetOption>;
  readonly author: ReadonlyArray<FacetOption>;
}) =>
  columns.map((column) =>
    column.id === "customer" || column.id === "author"
      ? { ...column, meta: { ...column.meta, facet: { options: facets[column.id] } } }
      : column,
  ) as typeof columns;

/** Which of the list's sorts this user may ask for: a price or margin they see. */
const sortsFor = (seePrices: boolean, seeMargins: boolean): ReadonlyArray<QuoteSort> =>
  quoteSorts.filter((by) =>
    by === "margin" ? seeMargins : by === "unitPrice" || by === "total" ? seePrices : true,
  );

/* ------------------------------------------------------------------------------------------ */
/* List                                                                                       */
/* ------------------------------------------------------------------------------------------ */

/**
 * The quotes table with its view tabs, search and filters, all run on the server, however many
 * quotes there are. Unit price and total need `prices.view` and the margin costs and prices;
 * their columns start hidden without.
 */
export function QuoteList({
  tab,
  onTabChange,
  lostReason,
  onLostReasonChange,
  showAllPrices = false,
  onShowAllPricesChange,
  newQuoteAction,
}: {
  readonly tab: QuoteTab;
  readonly onTabChange: (tab: QuoteTab) => void;
  /** On the Lost tab: only quotes lost for this reason code. */
  readonly lostReason?: string | undefined;
  readonly onLostReasonChange?: (code: string | undefined) => void;
  /** Every quote is open to show all its prices. */
  readonly showAllPrices?: boolean;
  readonly onShowAllPricesChange?: (all: boolean) => void;
  /** Offered in the empty state. */
  readonly newQuoteAction?: ReactNode;
}) {
  const access = useAccess();
  const seePrices = access.can("prices.view");
  const seeMargins = seePrices && access.can("costs.view");
  const sorts = useMemo(() => sortsFor(seePrices, seeMargins), [seePrices, seeMargins]);
  const query = useServerListQuery();
  const payload = useMemo((): PagedPayload<"pageQuotes"> => {
    const { status, approval, quoteType, customer, author } = query.filters;
    return {
      ...tabFilter[tab],
      ...(tab === "lost" && lostReason ? { lostReasonCode: lostReason } : {}),
      ...(query.search ? { search: query.search } : {}),
      ...(status ? { statuses: status as ReadonlyArray<QuoteStatus> } : {}),
      ...(approval ? { approvals: approval as ReadonlyArray<QuoteApprovalState> } : {}),
      ...(quoteType ? { quoteTypes: quoteType as ReadonlyArray<QuoteTypeId> } : {}),
      ...(customer ? { customerCodes: customer } : {}),
      ...(author ? { authors: author } : {}),
      ...(query.sort && (sorts as ReadonlyArray<string>).includes(query.sort.by)
        ? { sort: query.sort as { by: QuoteSort; desc: boolean } }
        : {}),
    };
  }, [tab, lostReason, query, sorts]);
  const list = useInfiniteList("pageQuotes", payload, quoteListPaging);
  const { result, rows } = list;
  const filtered = query.search !== undefined || Object.keys(query.filters).length > 0;
  // The counts on the tabs come from the totals over every quote, not from the rows loaded.
  const totals = useAtomValue(quoteSummaryQuery(ALL));
  const awaitingCount = AsyncResult.isSuccess(totals)
    ? totals.value.awaitingMyApprovalCount
    : undefined;
  // The AI tab shows while quotes converted by AI wait for a check (or while it is open).
  const uncheckedCount = AsyncResult.isSuccess(totals) ? totals.value.aiUnreviewedCount : 0;
  const tabs = quoteTabs.filter((t) => t !== "ai" || uncheckedCount > 0 || tab === "ai");
  const options = useAtomValue(quoteFilterOptionsAtom);
  const facets = AsyncResult.isSuccess(options) ? options.value : undefined;
  const columnsShown = useMemo(
    () =>
      columnsWith({
        customer: [
          ...(facets?.customers ?? []).map((c) => ({ value: c.code, label: c.name || c.code })),
          { value: "", label: "No customer" },
        ],
        author: (facets?.authors ?? []).map((a) => ({ value: a.id, label: a.name })),
      }),
    [facets],
  );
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
  // Quotes opened, or closed while every price is shown.
  const [switched, setSwitched] = useState<ReadonlySet<number>>(() => new Set());
  const minMarginPct = useMinMarginPct();
  const openPrices = useMemo<OpenPrices>(
    () => ({
      isOpen: (quoteNo) => showAllPrices !== switched.has(quoteNo),
      toggle: (quoteNo) =>
        setSwitched((now) => {
          const next = new Set(now);
          if (!next.delete(quoteNo)) next.add(quoteNo);
          return next;
        }),
      noun: seePrices ? "prices" : "quantities",
      minMarginPct,
    }),
    [showAllPrices, switched, seePrices, minMarginPct],
  );
  const otherPrices = (quote: QuoteSummary): ReadonlyArray<SubRow> =>
    openPrices.isOpen(quote.quoteNo)
      ? otherBreaks(quote).map((b) => ({
          key: b.seq,
          cells: {
            minQty: priceCells.quantity(b),
            unitPrice: priceCells.unitPrice(b),
            margin: priceCells.margin(b, minMarginPct),
            total: priceCells.total(b),
          },
        }))
      : [];
  const table = useDataTable({
    urlState: true,
    server: { sorts },
    data: rows,
    columns: columnsShown,
    getRowId: (r) => String(r.quoteNo),
    initialState: {
      columnVisibility: {
        pick: canPrint,
        quoteType: false,
        author: false,
        approval: false,
        unitPrice: seePrices,
        total: seePrices,
        margin: seeMargins,
      },
    },
  });

  return (
    <Panel contentClassName="space-y-4">
      <ListHead className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs className="min-w-0" value={tab} onValueChange={(v) => onTabChange(v as QuoteTab)}>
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
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            onClick={() => {
              setSwitched(new Set());
              onShowAllPricesChange?.(!showAllPrices);
            }}
          >
            {showAllPrices ? "Hide" : "Show"} all {openPrices.noun}
          </Button>
        </div>
        {tab === "lost" && (
          <LostReasons selected={lostReason} onSelect={(code) => onLostReasonChange?.(code)} />
        )}
        <DataTableToolbar table={table} searchPlaceholder="Search quotes, customers, refs…">
          <ExportCsvButton
            table={table}
            columns={quoteCsvColumns}
            filename="quotes"
            fetchAll={list.fetchAll}
          />
        </DataTableToolbar>
      </ListHead>
      {canPrint && (
        <PrintTogetherBar picked={[...picked.values()]} onClear={() => setPicked(new Map())} />
      )}
      {AsyncResult.builder(result)
        .onInitial(() => <DataTableSkeleton columns={8} />)
        .onFailure((cause) => (
          <EmptyMessage
            icon={CalculatorIcon}
            title="Couldn't load the quotes"
            description={describeCause(cause)}
          />
        ))
        .onSuccess(() => (
          <PrintPickContext.Provider value={pick}>
            <OpenPricesContext.Provider value={openPrices}>
              <DataTable
                table={table}
                subRows={otherPrices}
                getRowLink={(row) => ({
                  to: "/quotes/$quoteNo",
                  params: { quoteNo: String(row.quoteNo) },
                })}
                emptyState={
                  <EmptyMessage
                    icon={CalculatorIcon}
                    title={filtered ? "No quotes match" : "No quotes here"}
                    description={
                      filtered ? "Try another search or clear the filters." : tabEmpty[tab]
                    }
                    action={!filtered && tab === "all" ? newQuoteAction : undefined}
                  />
                }
              />
            </OpenPricesContext.Provider>
            <DataTableLoadMore list={list} noun="quotes" />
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
  const summaryResult = useAtomValue(quoteSummaryQuery(ALL));
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : undefined;

  // A failed query shows a dash rather than a skeleton that never resolves.
  const failed = AsyncResult.isFailure(summaryResult);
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
          summary ? (
            <span className={cn(summary.awaitingMyApprovalCount > 0 && "text-warning-ink")}>
              {formatInteger(summary.awaitingMyApprovalCount)}
            </span>
          ) : (
            pending(failed)
          )
        }
        footer={summary && <span>submitted and waiting for you</span>}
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
