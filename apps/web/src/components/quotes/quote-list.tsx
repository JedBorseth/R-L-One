import { useAtomValue } from "@effect/atom-react";
import {
  type IsoDate,
  type QuoteApprovalState,
  type QuoteFilter,
  type QuoteSort,
  type QuoteStatus,
  type QuoteSummary,
  type QuoteTypeId,
  quoteSorts,
} from "@rl-one/domain";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CalculatorIcon,
  FilePenLineIcon,
  FilesIcon,
  GaugeIcon,
  HourglassIcon,
  PrinterIcon,
  SendIcon,
  ShapesIcon,
  TrophyIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useContext, useMemo, useState } from "react";
import { AiUncheckedBadge } from "@/components/app/ai-conversion";
import { Code, EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { RepLabel, useRepNames } from "@/components/customers/rep-label";
import { besideStatus } from "@/components/data-table/condensed";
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
import { DateInput } from "@/components/date-input";
import { quoteCsvColumns, withRepNames } from "@/components/exports/list-columns";
import { ItemFlags } from "@/components/item-flags";
import { OneLine } from "@/components/one-line";
import { PeriodFilter } from "@/components/period-filter";
import { NameAndCode } from "@/components/purchasing/cells";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate, formatInteger, formatMoneyCompact, formatPercent } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { useRememberRecordList } from "@/lib/record-list";
import { cn } from "@/lib/utils";
import { quoteFilterOptionsAtom, quoteListPaging, quoteSummaryQuery } from "@/rpc/quotes";
import { ChangeQuoteTypeDialog } from "./change-type-dialog";
import {
  ApprovalBadge,
  approvalBesideStatus,
  approvalKey,
  approvalOptions,
  isExpired,
  quoteStatusOptions,
  quoteTypeOptions,
  quoteTypeTitle,
} from "./editor/badges";
import {
  MinMarginCell,
  type OpenPrices,
  OpenPricesButton,
  OpenPricesContext,
  otherPriceRows,
  PickBox,
  type PrintPick,
  PrintPickContext,
} from "./list-cells";
import { LowMarginFlag, minBreak, PriceCount, priceCells, useMinMarginPct } from "./list-prices";
import { LostQuotesDialog } from "./lost-dialog";
import { QuoteStatusCell, QuoteStatusHost } from "./quote-status-dialogs";
import { type QuoteTab, quoteTabs } from "./quote-tabs";
import { printBlockers, useCanPrintQuotes } from "./workflow/print-page";

const tabLabel: Record<QuoteTab, string> = {
  all: "All",
  approval: "Needs my approval",
  ai: "AI, not checked",
  draft: "Drafts",
  sent: "Sent",
  convert: "To convert",
  won: "Won",
  lost: "Lost",
};

const tabFilter: Record<QuoteTab, QuoteFilter> = {
  all: {},
  approval: { awaitingMyApproval: true },
  ai: { aiUnreviewed: true },
  // What AI read waits on its own tab until someone checks it: it is nobody's draft yet.
  draft: { status: "draft", aiUnreviewed: false },
  sent: { status: "sent" },
  convert: { awaitingConversion: true },
  won: { status: "won" },
  lost: { status: "lost" },
};

const tabEmpty: Record<QuoteTab, string> = {
  all: "No quotes yet. Start one: it takes a minute.",
  approval: "Nothing is waiting for your approval.",
  ai: "No quotes converted by AI are waiting to be checked.",
  draft: "No drafts in progress.",
  sent: "No quotes are waiting on a customer.",
  convert: "No won quote is waiting to be converted.",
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
 * The quote's date where the list has no room for its Date column: under the number, or in
 * compact view at the end of the title, whose length widens nothing. Always drawn and shown by
 * CSS: text that came and went with the column would make the list fit itself again, for ever
 * (`useFitToWidth`).
 */
function DateInRow({
  quote,
  className,
}: {
  readonly quote: QuoteSummary;
  readonly className: string;
}) {
  return (
    <span
      title="Quote date"
      className={cn(
        "tabular text-muted-foreground text-[11px] font-normal whitespace-nowrap",
        className,
      )}
    >
      {formatDate(quote.quoteDate)}
    </span>
  );
}

/** The title, how many prices it has and a low margin at one of them, on one line. */
function TitleCell({ quote: q }: { readonly quote: QuoteSummary }) {
  const { isOpen, noun, minMarginPct } = useContext(OpenPricesContext);
  const title = q.title || "Untitled";
  return (
    // In compact view its own width doesn't count (`contain`): it takes the room the other columns
    // leave, so that they can say everything on one line. `data-whole` keeps it from wrapping.
    <div
      data-whole=""
      className="max-w-[200px] min-w-32 md:max-lg:max-w-32 lg:min-w-[180px] min-[1440px]:max-w-[320px] compact:max-w-none compact:min-w-40 compact:[contain:inline-size] in-[[data-fit-asides=all]]:min-w-28"
      title={q.description ? `${title} · ${q.description}` : title}
    >
      <div className="flex items-baseline gap-1.5">
        <span className="min-w-0 truncate font-medium">{title}</span>
        {/* Under one another where the title has two lines (`data-table/fit.ts`). */}
        <span
          data-many-lines=""
          className="flex shrink-0 items-baseline gap-1.5 compact:flex-1 in-data-fit-two:flex-col in-data-fit-two:gap-0"
        >
          <PriceCount quote={q} noun={noun} />
          {!isOpen(q.quoteNo) && <LowMarginFlag quote={q} minMarginPct={minMarginPct} />}
          <DateInRow
            quote={q}
            className="ml-auto hidden shrink-0 compact:[tr:not(:has(>[data-col=quoteDate]))_&]:inline compact:in-[[data-left-out~=quoteDate]]:inline"
          />
        </span>
      </div>
      <div className="text-muted-foreground truncate text-xs font-normal compact:hidden">
        {quoteTypeTitle(q.quoteType)}
        {q.description ? ` · ${q.description}` : ""}
      </div>
    </div>
  );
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
        <div className="grid gap-0.5 compact:flex compact:items-baseline compact:gap-1.5">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Code>{info.getValue()}</Code>
            <ItemFlags ids={q.flagIds} />
          </span>
          {q.replacedBy !== null ? (
            <span className="text-muted-foreground text-[11px]">Replaced by {q.replacedBy}</span>
          ) : q.versionCount > 1 ? (
            <span
              className="text-muted-foreground text-[11px]"
              title={`Version ${q.versionNo} of ${q.versionCount}`}
            >
              <span className="compact:hidden">Version </span>
              <span className="hidden compact:inline">v</span>
              {q.versionNo} of {q.versionCount}
            </span>
          ) : null}
          <DateInRow
            quote={q}
            className="compact:hidden [:not([data-left-out~=quoteDate])>table_tr:has(>[data-col=quoteDate])_&]:hidden"
          />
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
        <NameAndCode
          name={info.row.original.customerName ?? ""}
          code={info.row.original.customerCode}
        />
      ) : (
        <span className="text-muted-foreground">No customer</span>
      ),
    filterFn: "oneOf",
    meta: { label: "Customer", facet: {} },
  }),
  columnHelper.accessor((q) => q.repCode ?? "", {
    id: "rep",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Rep" />,
    cell: (info) => <RepLabel code={info.getValue() || null} />,
    filterFn: "oneOf",
    meta: { priority: 3, label: "Rep", facet: {} },
  }),
  columnHelper.accessor(
    (q) => `${q.title} ${q.yourRef} ${q.description} ${quoteTypeTitle(q.quoteType)}`,
    {
      id: "title",
      header: ({ column }) => <DataTableColumnHeader column={column} title="Title" />,
      cell: (info) => <TitleCell quote={info.row.original} />,
      meta: { label: "Title", cellClassName: "compact:w-full" },
    },
  ),
  columnHelper.accessor("yourRef", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Customer ref" />,
    cell: (info) => <OneLine className="max-w-40">{info.getValue()}</OneLine>,
    meta: { priority: 3, label: "Customer ref" },
  }),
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
    meta: { priority: "phone", label: "Min qty", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.unitPrice ?? 0, {
    id: "unitPrice",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Unit price" />,
    cell: (info) => priceCells.unitPrice(minBreak(info.row.original)),
    meta: { priority: "phone", label: "Unit price", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.marginPct ?? 0, {
    id: "margin",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Margin" />,
    cell: (info) => <MinMarginCell quote={info.row.original} />,
    meta: { priority: "phone", label: "Margin", align: "right" },
  }),
  columnHelper.accessor((q) => minBreak(q)?.total ?? 0, {
    id: "total",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Total" />,
    cell: (info) => priceCells.total(minBreak(info.row.original)),
    meta: { priority: "phone", label: "Total", align: "right" },
  }),
  columnHelper.accessor("status", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: (info) => {
      const q = info.row.original;
      return (
        <div className="grid justify-items-start gap-0.5 compact:flex compact:flex-wrap compact:items-center compact:gap-x-1.5">
          <QuoteStatusCell quote={q} />
          {approvalBesideStatus(q) && !info.table.getColumn("approval")?.getIsVisible() && (
            <span className={besideStatus}>
              <ApprovalBadge quote={q} />
            </span>
          )}
          {q.aiUnreviewed && (
            <span className={besideStatus}>
              <AiUncheckedBadge />
            </span>
          )}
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
    cell: (info) => <ApprovalBadge quote={info.row.original} />,
    filterFn: "oneOf",
    meta: { priority: 2, label: "Approval", facet: { options: approvalOptions } },
  }),
  columnHelper.accessor("quoteDate", {
    header: ({ column }) => <DataTableColumnHeader column={column} title="Date" />,
    cell: (info) => {
      const q = info.row.original;
      const expired = isExpired(q);
      return (
        <div className="tabular whitespace-nowrap compact:flex compact:items-baseline compact:gap-1.5">
          <div className="text-muted-foreground">{formatDate(info.getValue())}</div>
          {(q.status === "draft" || q.status === "sent") && (
            <div
              className={cn(
                "text-xs",
                expired
                  ? "text-warning-ink font-medium"
                  : "text-muted-foreground/70 compact:hidden",
              )}
              title={`Valid to ${formatDate(q.validUntil)}`}
            >
              {expired ? "expired" : "valid to"}
              <span className="compact:hidden"> {formatDate(q.validUntil)}</span>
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
  readonly rep: ReadonlyArray<FacetOption>;
  readonly author: ReadonlyArray<FacetOption>;
}) =>
  columns.map((column) =>
    column.id === "customer" || column.id === "rep" || column.id === "author"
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
 * quotes there are. Unit price and total need `prices.view` and the margin `margins.view`
 * too; their columns start hidden without.
 */
export function QuoteList({
  tab,
  onTabChange,
  mine = false,
  onMineChange,
  expired = false,
  onExpiredChange,
  from,
  to,
  onDatesChange,
  wonFrom,
  wonTo,
  onWonDatesClear,
  lostReason,
  onLostReasonChange,
  showAllPrices = false,
  onShowAllPricesChange,
  newQuoteAction,
  rowLink,
  onReview,
}: {
  readonly tab: QuoteTab;
  readonly onTabChange: (tab: QuoteTab) => void;
  /** Only quotes the user started, on any tab. */
  readonly mine?: boolean;
  readonly onMineChange?: (on: boolean) => void;
  /** Only drafts and sent quotes past their valid-until date; no handler hides the choice. */
  readonly expired?: boolean;
  readonly onExpiredChange?: ((on: boolean) => void) | undefined;
  /** Only quotes dated from this day, and up to this one. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly onDatesChange?: (dates: { from?: string; to?: string }) => void;
  /** Only quotes won between these days, as the dashboard counts them. */
  readonly wonFrom?: string | undefined;
  readonly wonTo?: string | undefined;
  readonly onWonDatesClear?: () => void;
  /** On the Lost tab: only quotes lost for this reason code. */
  readonly lostReason?: string | undefined;
  readonly onLostReasonChange?: (code: string | undefined) => void;
  /** Every quote is open to show all its prices. */
  readonly showAllPrices?: boolean;
  readonly onShowAllPricesChange?: (all: boolean) => void;
  /** Offered in the empty state. */
  readonly newQuoteAction?: ReactNode;
  /** Where a row goes, when not to the quote's page (the quick look, on the approval queue). */
  readonly rowLink?: ((quote: QuoteSummary) => LinkProps) | undefined;
  /** Opens a quote for an approver to look over, from its status. */
  readonly onReview?: (quoteNo: number) => void;
}) {
  const repNames = useRepNames();
  const access = useAccess();
  const seePrices = access.can("prices.view");
  const seeMargins = seePrices && access.can("margins.view");
  const sorts = useMemo(() => sortsFor(seePrices, seeMargins), [seePrices, seeMargins]);
  const query = useServerListQuery();
  const payload = useMemo((): PagedPayload<"pageQuotes"> => {
    const { status, approval, quoteType, customer, rep, author } = query.filters;
    return {
      ...tabFilter[tab],
      ...(mine ? { mine: true } : {}),
      ...(expired ? { expired: true } : {}),
      ...(from ? { from: from as IsoDate } : {}),
      ...(to ? { to: to as IsoDate } : {}),
      ...(wonFrom ? { wonFrom: wonFrom as IsoDate } : {}),
      ...(wonTo ? { wonTo: wonTo as IsoDate } : {}),
      ...(tab === "lost" && lostReason ? { lostReasonCode: lostReason } : {}),
      ...(query.search ? { search: query.search } : {}),
      ...(status ? { statuses: status as ReadonlyArray<QuoteStatus> } : {}),
      ...(approval ? { approvals: approval as ReadonlyArray<QuoteApprovalState> } : {}),
      ...(quoteType ? { quoteTypes: quoteType as ReadonlyArray<QuoteTypeId> } : {}),
      ...(customer ? { customerCodes: customer } : {}),
      ...(rep ? { repCodes: rep } : {}),
      ...(author ? { authors: author } : {}),
      ...(query.sort && (sorts as ReadonlyArray<string>).includes(query.sort.by)
        ? { sort: query.sort as { by: QuoteSort; desc: boolean } }
        : tab === "approval"
          ? // The one that has waited longest is answered first.
            { sort: { by: "quoteDate" as const, desc: false } }
          : {}),
    };
  }, [tab, mine, expired, from, to, wonFrom, wonTo, lostReason, query, sorts]);
  useRememberRecordList("pageQuotes", payload);
  const list = useInfiniteList("pageQuotes", payload, quoteListPaging);
  const { result, rows } = list;
  const filtered =
    query.search !== undefined ||
    Object.keys(query.filters).length > 0 ||
    mine ||
    expired ||
    from !== undefined ||
    to !== undefined ||
    wonFrom !== undefined ||
    wonTo !== undefined;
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
        rep: [
          ...(facets?.reps ?? []).map((r) => ({ value: r.code, label: r.name })),
          { value: "", label: "No rep" },
        ],
        author: (facets?.authors ?? []).map((a) => ({ value: a.id, label: a.name })),
      }),
    [facets],
  );
  const canPrint = useCanPrintQuotes();
  const canLose = access.canCall("setQuoteStatus");
  const canMove = access.canCall("changeQuoteType");
  const canPick = canPrint || canLose || canMove;
  const [picked, setPicked] = useState<ReadonlyMap<number, QuoteSummary>>(() => new Map());
  const pick = useMemo<PrintPick | null>(
    () =>
      canPick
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
    [canPick, picked],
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
    openPrices.isOpen(quote.quoteNo) ? otherPriceRows(quote, minMarginPct) : [];
  const table = useDataTable({
    urlState: true,
    server: { sorts, list },
    data: rows,
    columns: columnsShown,
    getRowId: (r) => String(r.quoteNo),
    initialState: {
      columnVisibility: {
        pick: canPick,
        rep: false,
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
    <QuoteStatusHost {...(onReview ? { onReview } : {})}>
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
            <div className="flex flex-wrap items-center gap-2">
              {onDatesChange && <QuoteDates from={from} to={to} onChange={onDatesChange} />}
              <Narrow on={mine} onChange={onMineChange}>
                Mine
              </Narrow>
              <Narrow on={expired} onChange={onExpiredChange}>
                Expired
              </Narrow>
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
          </div>
          {(wonFrom || wonTo) && (
            <p className="flex flex-wrap items-center gap-1.5 text-sm">
              Won {wonFrom && `from ${formatDate(wonFrom)}`} {wonTo && `to ${formatDate(wonTo)}`}
              <span className="text-muted-foreground">
                by the day the customer accepted; old items quoted again are left out
              </span>
              <Button variant="ghost" size="sm" className="h-7" onClick={onWonDatesClear}>
                Show all won
              </Button>
            </p>
          )}
          {tab === "lost" && (
            <LostReasons selected={lostReason} onSelect={(code) => onLostReasonChange?.(code)} />
          )}
          <DataTableToolbar
            table={table}
            searchPlaceholder="Search quotes, customers, refs, dies, notes…"
          >
            <ExportCsvButton
              table={table}
              columns={(quotes) => withRepNames(quoteCsvColumns(quotes), repNames)}
              filename="quotes"
              fetchAll={list.fetchAll}
            />
          </DataTableToolbar>
        </ListHead>
        {canPick && (
          <PickedBar
            picked={[...picked.values()]}
            canPrint={canPrint}
            canLose={canLose}
            canMove={canMove}
            onClear={() => setPicked(new Map())}
          />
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
                  oneLine
                  subRows={otherPrices}
                  getRowLink={
                    rowLink ??
                    ((row) => ({
                      to: "/quotes/$quoteNo",
                      params: { quoteNo: String(row.quoteNo) },
                    }))
                  }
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
    </QuoteStatusHost>
  );
}

/** The days quotes were dated between; either end may be left open. */
function QuoteDates({
  from,
  to,
  onChange,
}: {
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly onChange: (dates: { from?: string; to?: string }) => void;
}) {
  const set = (next: { from: string | undefined; to: string | undefined }) =>
    onChange({
      ...(next.from ? { from: next.from } : {}),
      ...(next.to ? { to: next.to } : {}),
    });
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="text-muted-foreground">Dated</span>
      <DateInput
        aria-label="Dated from"
        className="h-8 w-36"
        max={to}
        value={from}
        onChange={(day) => set({ from: day, to })}
      />
      <span className="text-muted-foreground">to</span>
      <DateInput
        aria-label="Dated to"
        className="h-8 w-36"
        min={from}
        value={to}
        onChange={(day) => set({ from, to: day })}
      />
      <PeriodFilter
        compact
        label="Dated in"
        from={from}
        to={to}
        onChange={onChange}
        onClear={() => onChange({})}
      />
      {(from || to) && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Clear the dates"
          onClick={() => onChange({})}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}

/** A press-on, press-off filter beside the tabs; nothing where it doesn't apply. */
function Narrow({
  on,
  onChange,
  children,
}: {
  readonly on: boolean;
  readonly onChange: ((on: boolean) => void) | undefined;
  readonly children: ReactNode;
}) {
  if (!onChange) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={on}
      className={cn("h-8", on && "bg-brand-soft text-brand-ink hover:bg-brand-soft")}
      onClick={() => onChange(!on)}
    >
      {children}
    </Button>
  );
}

/**
 * The quotes ticked on the list. One customer's go on one customer's copy (`/quotes/print`)
 * to print or save as one PDF; quotes the print rules refuse say why, and can't be printed. The
 * drafts and sent quotes among them, whoever they are for, can be marked lost for one reason, and
 * the Custom drafts moved to the quote type they really are.
 */
function PickedBar({
  picked,
  canPrint,
  canLose,
  canMove,
  onClear,
}: {
  readonly picked: ReadonlyArray<QuoteSummary>;
  readonly canPrint: boolean;
  readonly canLose: boolean;
  readonly canMove: boolean;
  readonly onClear: () => void;
}) {
  const [losing, setLosing] = useState(false);
  const [moving, setMoving] = useState(false);
  if (picked.length === 0) {
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <FilesIcon className="size-3.5 shrink-0" />
        {[
          ...(canPrint
            ? ["Tick quotes for one customer to print them together or save them as one PDF."]
            : []),
          ...(canLose ? [`Tick ${canPrint ? "any " : ""}quotes to mark them lost together.`] : []),
          ...(canMove ? ["Tick Custom drafts to move them to the type they really are."] : []),
        ].join(" ")}
      </p>
    );
  }
  const blockers = canPrint ? printBlockers(picked) : [];
  const open = picked.filter((q) => q.status === "draft" || q.status === "sent");
  const custom = picked.filter((q) => q.quoteType === "custom" && q.status === "draft");
  const customer = picked[0]?.customerName ?? picked[0]?.customerCode ?? "";
  const nos = [...picked].sort((a, b) => a.quoteNo - b.quoteNo).map((q) => q.quoteNo);
  return (
    <section
      aria-label={canPrint ? "Print together" : "Quotes picked"}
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
        {canLose && open.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setLosing(true)}>
            <XIcon />
            Mark {open.length === picked.length ? "" : `${open.length} `}lost
          </Button>
        )}
        <LostQuotesDialog quotes={open} open={losing} onOpenChange={setLosing} onDone={onClear} />
        {canMove && custom.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setMoving(true)}>
            <ShapesIcon />
            Change type{custom.length === picked.length ? "" : ` of ${custom.length}`}
          </Button>
        )}
        <ChangeQuoteTypeDialog
          quotes={custom}
          open={moving}
          onOpenChange={setMoving}
          onDone={onClear}
        />
        {!canPrint ? null : blockers.length > 0 ? (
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
