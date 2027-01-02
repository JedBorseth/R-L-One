import { useAtomValue } from "@effect/atom-react";
import {
  type DespatchHistoryLine,
  type DespatchTiming,
  type IsoDate,
  notOnTimeText,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { ListHead } from "@/components/data-table/frozen";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { PagedView } from "@/components/paged-view";
import { PrintPdfDialog } from "@/components/pdf/report/viewer";
import { PeriodFilter } from "@/components/period-filter";
import { type ReportColumn, ReportTable, whyColumn } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { type CsvColumn, cents, csvOf, downloadCsv } from "@/lib/csv";
import {
  date,
  formatDate,
  formatInteger,
  formatNumber,
  qty,
  rowsSoFar,
  todayIso,
} from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { type InfiniteList, pagedQuery } from "@/lib/paged-list";
import { cn } from "@/lib/utils";
import { despatchKey } from "@/rpc/despatch";
import { RlOneClient } from "@/rpc-client";
import { type BolsSearch, type BolsViewProps, CustomerFilter, positive } from "./bols-search";
import { PrintBolsButton } from "./despatch-notes-print";
import { OnTimeShare } from "./on-time-share";

const shippedLineKeys = { reactivityKeys: [despatchKey] };

const timingMeta: Record<DespatchTiming, { label: string; tone: Tone }> = {
  early: { label: "Early", tone: "info" },
  on_time: { label: "On time", tone: "success" },
  late: { label: "Late", tone: "critical" },
  not_delivered: { label: "Not delivered", tone: "warning" },
};

/** How far off the due date a line was delivered: "2 days", or "" on the day. */
const daysOff = ({ daysLate }: DespatchHistoryLine) => {
  const days = Math.abs(daysLate ?? 0);
  return days === 0 ? "" : `${days} ${days === 1 ? "day" : "days"}`;
};

/** Why it is late or not delivered, in words; "" when it is neither. */
const whyText = ({ why }: DespatchHistoryLine) => (why ? notOnTimeText(why) : "");

/**
 * The list's columns. On a tight screen the customer's reference, the description, Why
 * and last the customer's PO are left out; every other one stays, and the list
 * scrolls in its box when they don't fit. One left out still prints (`ReportTable`), so the printed
 * list always carries the customer's PO and their reference.
 */
const listColumns = (show: "value" | "weight"): ReadonlyArray<ReportColumn<DespatchHistoryLine>> =>
  (
    [
      { header: "Shipped", value: (l) => l.despatchDate, cell: (l) => date(l.despatchDate) },
      { header: "Due", value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
      {
        header: "BOL",
        value: (l) => l.despatchNo,
        cell: (l) => <DespatchLink despatchNo={l.despatchNo} />,
      },
      {
        header: "Customer PO",
        priority: 1,
        value: (l) => l.customerPo,
        cell: (l) => (
          <OneLine fill className="min-w-24">
            {l.customerPo}
          </OneLine>
        ),
      },
      {
        header: "Order",
        value: orderNumber,
        cell: (l) => <OrderLink orderNo={l.orderNo}>{orderNumber(l)}</OrderLink>,
      },
      {
        header: "Code",
        priority: "phone",
        value: (l) => l.customerCode,
        cell: (l) => <CustomerLink code={l.customerCode} />,
      },
      {
        header: "Customer",
        className: "w-1/6",
        value: (l) => l.customerName,
        cell: (l) => <OneLine fill>{l.customerName}</OneLine>,
      },
      {
        header: "Customer ref",
        priority: 3,
        value: (l) => l.customerRef,
        cell: (l) => (
          <OneLine fill className="min-w-24">
            {l.customerRef}
          </OneLine>
        ),
      },
      {
        header: "Item",
        priority: "phone",
        value: (l) => l.partNo,
        cell: (l) => (
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-xs print:text-[length:inherit]">{l.partNo}</span>
            <ItemFlags ids={l.flagIds} />
          </span>
        ),
      },
      {
        header: "Description",
        priority: 3,
        className: "w-1/6",
        value: (l) => l.description,
        cell: (l) => (
          <OneLine fill className="text-muted-foreground">
            {l.description}
          </OneLine>
        ),
      },
      { header: "Quantity", numeric: true, value: (l) => l.quantity, cell: (l) => qty(l.quantity) },
      show === "weight"
        ? {
            header: "Weight (lb)",
            priority: "phone",
            numeric: true,
            value: (l) => l.weight,
            cell: (l) => (l.weight === null ? "—" : formatNumber(l.weight)),
          }
        : {
            header: "Value",
            // Before the Customer PO, which the office looks a shipment up by.
            priority: 2,
            numeric: true,
            value: (l) => l.value,
            cell: (l) => moneyIn(l.value, l),
          },
      {
        header: "On time",
        value: (l) => timingMeta[l.timing].label,
        cell: (l) => (
          // And why, where there is no room for that column.
          <span title={whyText(l) || undefined}>
            <StatusBadge tone={timingMeta[l.timing].tone}>{timingMeta[l.timing].label}</StatusBadge>
          </span>
        ),
      },
      { header: "Off by", value: daysOff },
      { ...whyColumn(whyText), priority: 2, manyLines: true, className: "min-w-28" },
    ] satisfies ReadonlyArray<ReportColumn<DespatchHistoryLine>>
  ).map((column: ReportColumn<DespatchHistoryLine>) => ({
    ...column,
    // Room on a landscape page for every column.
    className: cn("print:px-1", column.className),
  }));

/**
 * The export's columns: every field of a shipped line, the ones the screen leaves out when it
 * is narrow included. Value is left out for staff without `prices.view`, who are sent none.
 */
const csvColumns = (prices: boolean): ReadonlyArray<CsvColumn<DespatchHistoryLine>> => [
  { header: "Shipped", value: (l) => l.despatchDate },
  { header: "Due", value: (l) => l.dueOn },
  { header: "BOL", value: (l) => l.despatchNo },
  { header: "Order", value: (l) => l.orderNo },
  { header: "Line", value: (l) => l.lineNo },
  { header: "Customer PO", value: (l) => l.customerPo },
  { header: "Customer", value: (l) => l.customerCode },
  { header: "Customer name", value: (l) => l.customerName },
  { header: "Customer ref", value: (l) => l.customerRef },
  { header: "Item", value: (l) => l.partNo },
  { header: "Description", value: (l) => l.description },
  { header: "Style", value: (l) => l.styleNo },
  { header: "Quantity", value: (l) => l.quantity },
  ...(prices
    ? [
        { header: "Value", value: (l: DespatchHistoryLine) => cents(l.value) } as const,
        { header: "Currency", value: (l: DespatchHistoryLine) => l.currencyCode } as const,
      ]
    : []),
  { header: "Weight (lb)", value: (l) => l.weight },
  { header: "On time", value: (l) => timingMeta[l.timing].label },
  { header: "Days late", value: (l) => l.daysLate },
  { header: "Why", value: whyText },
];

/** What the filters in the URL ask the server for. */
const historyPayload = (search: BolsSearch) => ({
  ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
  ...(search.from ? { from: search.from as IsoDate } : {}),
  ...(search.to ? { to: search.to as IsoDate } : {}),
  ...(search.order ? { orderNo: search.order } : {}),
  ...(search.bol ? { despatchNo: search.bol } : {}),
  ...(search.style ? { styleNo: search.style } : {}),
  ...(search.late ? { lateOnly: true } : {}),
  ...(search.boughtIn ? { boughtInOnly: true } : {}),
  ...(search.sort ? { sort: search.sort } : {}),
});

/** What the dates in force cover, in words. */
const shippedBetween = (search: BolsSearch) =>
  search.from && search.to
    ? `${formatDate(search.from)} to ${formatDate(search.to)}`
    : search.from
      ? `from ${formatDate(search.from)}`
      : search.to
        ? `up to ${formatDate(search.to)}`
        : "All dates";

/** The filters in force, printed under the list's name. */
const printedFilters = (search: BolsSearch): ReadonlyArray<readonly [string, string]> => [
  ["Customer", search.customer?.toUpperCase() ?? "All"],
  ["Shipped", shippedBetween(search)],
  ...(search.order ? ([["Order", String(search.order)]] as const) : []),
  ...(search.bol ? ([["BOL", String(search.bol)]] as const) : []),
  ...(search.style ? ([["Style", search.style]] as const) : []),
  ...(search.late ? ([["Late", "Only"]] as const) : []),
  ...(search.boughtIn ? ([["Bought-in", "Only"]] as const) : []),
];

/**
 * How many of the lines went early, on time and late, and the share of deliveries on time, which is
 * the dashboard's and the On-time shipping report's for the same dates.
 */
function TimingSummary({ search }: { readonly search: BolsSearch }) {
  const { sort: _sort, ...filters } = historyPayload(search);
  const result = useAtomValue(RlOneClient.query("despatchTimingCounts", filters, shippedLineKeys));
  if (!AsyncResult.isSuccess(result)) return null;
  const { early, onTime, late, notDelivered, share } = result.value;
  const total = early + onTime + late + notDelivered;
  if (total === 0 && !share) return null;
  return (
    <div className="text-muted-foreground min-w-0 flex-1 basis-80 space-y-0.5 text-sm">
      {total > 0 && (
        <p data-testid="timing-summary">
          {formatInteger(total)} {total === 1 ? "line" : "lines"}: {formatInteger(early)} early,{" "}
          {formatInteger(onTime)} on time, {formatInteger(late)} late
          {notDelivered > 0 && `, ${formatInteger(notDelivered)} not delivered`}
        </p>
      )}
      {share && (
        <OnTimeShare {...share} from={search.from} to={search.to}>
          , counted as On-time shipping does: each order line once, late ones not shipped too, and
          none that isn't due yet.
        </OnTimeShare>
      )}
    </div>
  );
}

const lineKey = (l: DespatchHistoryLine) => String(l.despatchLineId);

/**
 * The shipped lines with what can be done with them: print the BOLs they are on, export them,
 * print the list. The screen loads them as it is scrolled; each of these fetches every line
 * that matches first, so a file or a printed list is never cut short.
 */
function ShippedLines({
  loaded,
  list,
  search,
  show,
  prices,
}: {
  readonly loaded: ReadonlyArray<DespatchHistoryLine>;
  readonly list: InfiniteList<DespatchHistoryLine, unknown>;
  readonly search: BolsSearch;
  readonly show: "value" | "weight";
  readonly prices: boolean;
}) {
  const [busy, setBusy] = useState<"export" | null>(null);
  const [fetched, setFetched] = useState<number | null>(null);

  const exportAll = async () => {
    setBusy("export");
    try {
      const lines = list.hasMore ? await list.fetchAll(setFetched) : loaded;
      downloadCsv(`shipped-lines-${todayIso()}.csv`, csvOf(csvColumns(prices), lines));
    } catch {
      toast.error("Couldn't export the shipped lines. Try again.");
    } finally {
      setBusy(null);
      setFetched(null);
    }
  };

  // Every matching line, fetched when the PDF is made: a printed list is never cut short.
  const makeList = async () => {
    const lines = list.hasMore ? await list.fetchAll() : loaded;
    const { renderReportPdf } = await import("@/components/pdf/report/render");
    return renderReportPdf({
      title: "Shipped lines",
      eyebrow: "Delivery and invoicing",
      parameters: printedFilters(search),
      tables: [
        printTable({
          columns: listColumns(show),
          rows: lines,
          rowKey: lineKey,
          empty: "No shipped lines match.",
        }),
      ],
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TimingSummary search={search} />
        <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
          <PrintBolsButton
            despatchNos={loaded.map((l) => l.despatchNo)}
            {...(list.hasMore
              ? {
                  fetchAll: async (onProgress) =>
                    (await list.fetchAll(onProgress)).map((l) => l.despatchNo),
                }
              : {})}
          />
          <Button
            variant="outline"
            className="tabular-nums"
            disabled={loaded.length === 0 || busy !== null}
            onClick={() => void exportAll()}
          >
            {busy === "export" ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {fetched === null ? "Export CSV" : `Exporting… ${rowsSoFar(fetched)}`}
          </Button>
          <PrintPdfDialog
            title="Shipped lines"
            fileName={`shipped-lines-${todayIso()}`}
            label="Print list"
            make={makeList}
            disabled={loaded.length === 0 || busy !== null}
          />
        </div>
      </div>
      <ReportTable
        label="Shipped lines"
        rows={loaded}
        columns={listColumns(show)}
        rowKey={lineKey}
        empty="No shipped lines match."
      />
    </div>
  );
}

/** What shipped, a row per line, and whether it went early, on time or late (`SOPe018`). */
export function ShippedLinesView({ search, setSearch }: BolsViewProps) {
  const prices = useAccess().can("prices.view");
  // Staff who can't see prices get no values, so weight is all there is to show.
  const show = prices ? (search.show ?? "value") : "weight";

  const lines = pagedQuery("pageDespatchHistory", historyPayload(search), {
    ...shippedLineKeys,
    rowKey: (l) => l.despatchLineId,
  });

  return (
    <div className="space-y-4">
      <ListHead className="print:hidden">
        <FilterBar>
          <CustomerFilter search={search} setSearch={setSearch} />
          <DateFilter
            label="Shipped from"
            value={search.from}
            onChange={(from) => setSearch({ from })}
          />
          <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
          <PeriodFilter
            from={search.from}
            to={search.to}
            onChange={setSearch}
            onClear={() => setSearch({ from: undefined, to: undefined })}
          />
          <SearchFilter
            label="Sales order"
            placeholder="Order number"
            className="grid w-full gap-1.5 sm:w-32"
            value={search.order ? String(search.order) : ""}
            onChange={(order) => setSearch({ order: positive(order) })}
          />
          <SearchFilter
            label="BOL"
            placeholder="BOL number"
            className="grid w-full gap-1.5 sm:w-32"
            value={search.bol ? String(search.bol) : ""}
            onChange={(bol) => setSearch({ bol: positive(bol) })}
          />
          <SearchFilter
            label="Style"
            placeholder="e.g. 0201"
            className="grid w-full gap-1.5 sm:w-28"
            value={search.style ?? ""}
            onChange={(style) => setSearch({ style: style.trim() || undefined })}
          />
          <SelectFilter
            label="Order by"
            value={search.sort}
            allLabel="Date"
            options={[
              ["note", "BOL"],
              ["order", "Order"],
            ]}
            onChange={(sort) => setSearch({ sort })}
          />
          {prices && (
            <SelectFilter
              label="Show"
              value={search.show}
              allLabel="Value"
              options={[["weight", "Weight"]]}
              onChange={(next) => setSearch({ show: next })}
            />
          )}
          <CheckboxFilter
            label="Late only"
            checked={search.late === true}
            onChange={(late) => setSearch({ late: late || undefined })}
          />
          <CheckboxFilter
            label="Bought-in only"
            checked={search.boughtIn === true}
            onChange={(boughtIn) => setSearch({ boughtIn: boughtIn || undefined })}
          />
        </FilterBar>
      </ListHead>
      <PagedView query={lines} noun="lines">
        {(rows, list) => (
          <ShippedLines
            // Another search starts again: nothing fetched for the last one is kept.
            key={JSON.stringify(historyPayload(search))}
            loaded={rows}
            list={list}
            search={search}
            show={show}
            prices={prices}
          />
        )}
      </PagedView>
    </div>
  );
}
