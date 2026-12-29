import { useAtomSet } from "@effect/atom-react";
import type { DespatchHistoryLine, DespatchTiming, IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { DownloadIcon, Loader2Icon, PrinterIcon } from "lucide-react";
import { useState } from "react";
import { flushSync } from "react-dom";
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
import { CustomerLink, DespatchLink, OrderRef } from "@/components/links";
import { PrintStyles } from "@/components/print/print-page";
import { QueryView } from "@/components/query-view";
import {
  REPORT_PAGE,
  type ReportColumn,
  ReportParameters,
  ReportTable,
} from "@/components/report/report";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { date, formatDate, formatNumber, money, qty, todayIso } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";
import { type BolsSearch, type BolsViewProps, CustomerFilter, positive } from "./bols-search";
import { PrintBolsButton } from "./despatch-notes-print";

/** The lines the screen lists until it is printed: Print list and Export CSV take them all. */
const LIMIT = 500;
/** The lines asked for at a time when taking them all: the most the server sends at once. */
const ALL_PAGE = 1000;

/** The lines again, asked for on demand: every one that matches, to print or export. */
const despatchHistoryLookup = RlOneClient.lookup("listDespatchHistory");

const timingMeta: Record<DespatchTiming, { label: string; tone: Tone }> = {
  early: { label: "Early", tone: "info" },
  on_time: { label: "On time", tone: "success" },
  late: { label: "Late", tone: "critical" },
};

function Timing({ line }: { line: DespatchHistoryLine }) {
  const meta = timingMeta[line.timing];
  const days = Math.abs(line.daysLate);
  return (
    <span className="flex items-center gap-1.5">
      <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
      {days > 0 && (
        <span className="text-muted-foreground text-xs">
          {days} {days === 1 ? "day" : "days"}
        </span>
      )}
    </span>
  );
}

/**
 * The list's columns. A column left out to fit the screen still prints (`ReportTable`), so the
 * printed list always carries the due date, the customer's PO and their reference.
 */
const listColumns = (
  show: "value" | "weight",
): ReadonlyArray<ReportColumn<DespatchHistoryLine>> => [
  { header: "Shipped", value: (l) => l.despatchDate, cell: (l) => date(l.despatchDate) },
  { header: "Due", priority: 2, value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  {
    header: "BOL",
    value: (l) => l.despatchNo,
    cell: (l) => <DespatchLink despatchNo={l.despatchNo} />,
  },
  {
    header: "Customer PO / order",
    priority: 1,
    value: (l) => l.customerPo,
    cell: (l) => <OrderRef link orderNo={l.orderNo} lineNo={l.lineNo} customerPo={l.customerPo} />,
  },
  {
    header: "Customer",
    value: (l) => l.customerCode,
    cell: (l) => (
      <span className="flex flex-col">
        <CustomerLink code={l.customerCode} />
        <span className="text-muted-foreground max-w-40 truncate text-xs">{l.customerName}</span>
      </span>
    ),
  },
  {
    header: "Customer ref",
    priority: 3,
    value: (l) => l.customerRef,
    cell: (l) => l.customerRef || "—",
  },
  {
    header: "Item",
    value: (l) => l.partNo,
    cell: (l) => (
      <span className="flex flex-col">
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-xs">{l.partNo}</span>
          <ItemFlags ids={l.flagIds} />
        </span>
        <span className="text-muted-foreground max-w-56 truncate text-xs">{l.description}</span>
      </span>
    ),
  },
  { header: "Quantity", numeric: true, value: (l) => l.quantity, cell: (l) => qty(l.quantity) },
  show === "weight"
    ? {
        header: "Weight (lb)",
        numeric: true,
        value: (l) => l.weight,
        cell: (l) => (l.weight === null ? "—" : formatNumber(l.weight)),
      }
    : { header: "Value", numeric: true, value: (l) => l.value, cell: (l) => money(l.value) },
  {
    header: "On time",
    value: (l) => timingMeta[l.timing].label,
    cell: (l) => <Timing line={l} />,
  },
];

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
  ...(prices ? [{ header: "Value", value: (l: DespatchHistoryLine) => l.value } as const] : []),
  { header: "Weight (lb)", value: (l) => l.weight },
  { header: "On time", value: (l) => timingMeta[l.timing].label },
  { header: "Days late", value: (l) => l.daysLate },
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

/**
 * Every shipped line that matches the filters, not only the lines the screen lists: asks the
 * server again, a thousand at a time, until none are left.
 */
function useAllLines(search: BolsSearch) {
  const fetchPage = useAtomSet(despatchHistoryLookup, { mode: "promiseExit" });
  return async (): Promise<ReadonlyArray<DespatchHistoryLine>> => {
    const lines = new Map<number, DespatchHistoryLine>();
    for (let offset = 0; ; offset += ALL_PAGE) {
      const exit = await fetchPage({
        payload: { ...historyPayload(search), limit: ALL_PAGE, offset },
      });
      if (Exit.isFailure(exit)) throw exit.cause;
      // A line that moved to the next page while the pages came is listed once.
      for (const line of exit.value) lines.set(line.despatchLineId, line);
      if (exit.value.length < ALL_PAGE) break;
    }
    return [...lines.values()];
  };
}

/** What the dates in force cover, in words. */
const shippedBetween = (search: BolsSearch) =>
  search.from && search.to
    ? `${formatDate(search.from)} to ${formatDate(search.to)}`
    : search.from
      ? `from ${formatDate(search.from)}`
      : search.to
        ? `up to ${formatDate(search.to)}`
        : "All dates";

/** The filters in force, printed above the list (the filter controls do not print). */
function PrintedFilters({ search }: { readonly search: BolsSearch }) {
  return (
    <ReportParameters
      facts={[
        ["Customer", search.customer?.toUpperCase() ?? "All"],
        ["Shipped", shippedBetween(search)],
        ...(search.order ? ([["Order", String(search.order)]] as const) : []),
        ...(search.bol ? ([["BOL", String(search.bol)]] as const) : []),
        ...(search.style ? ([["Style", search.style]] as const) : []),
        ...(search.late ? ([["Late", "Only"]] as const) : []),
        ...(search.boughtIn ? ([["Bought-in", "Only"]] as const) : []),
        ["Printed", formatDate(todayIso())],
      ]}
    />
  );
}

/** How many lines went early, on time and late, and the share on time or early. */
function TimingSummary({ rows }: { rows: ReadonlyArray<DespatchHistoryLine> }) {
  if (rows.length === 0) return null;
  const count = (timing: DespatchTiming) => rows.filter((r) => r.timing === timing).length;
  const late = count("late");
  const onTimePct = Math.round(((rows.length - late) / rows.length) * 100);
  return (
    <p className="text-muted-foreground text-sm" data-testid="timing-summary">
      {rows.length} {rows.length === 1 ? "line" : "lines"}: {count("early")} early,{" "}
      {count("on_time")} on time, {late} late · {onTimePct}% on or before the due date
    </p>
  );
}

/**
 * The shipped lines with what can be done with them: print the BOLs they are on, export them,
 * print the list. The screen lists the first `LIMIT`; when more match, Export CSV and Print
 * list fetch every one first, so a file or a printed list is never cut short.
 */
function ShippedLines({
  listed,
  search,
  show,
  prices,
}: {
  readonly listed: ReadonlyArray<DespatchHistoryLine>;
  readonly search: BolsSearch;
  readonly show: "value" | "weight";
  readonly prices: boolean;
}) {
  const fetchAll = useAllLines(search);
  const [busy, setBusy] = useState<"export" | "print" | null>(null);
  // Every matching line, while the list prints.
  const [printing, setPrinting] = useState<ReadonlyArray<DespatchHistoryLine> | null>(null);
  const cutOff = listed.length >= LIMIT;
  const rows = printing ?? listed;

  const exportAll = async () => {
    setBusy("export");
    try {
      const lines = cutOff ? await fetchAll() : listed;
      downloadCsv(`shipped-lines-${todayIso()}.csv`, csvOf(csvColumns(prices), lines));
    } catch {
      toast.error("Couldn't export the shipped lines. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const printList = async () => {
    if (cutOff) {
      setBusy("print");
      try {
        const lines = await fetchAll();
        // On the page before the print dialog opens.
        flushSync(() => setPrinting(lines));
      } catch {
        toast.error("Couldn't load every shipped line to print. Try again.");
        return;
      } finally {
        setBusy(null);
      }
    }
    window.print();
    setPrinting(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TimingSummary rows={rows} />
        <div className="ml-auto flex flex-wrap items-center gap-2 print:hidden">
          <PrintBolsButton despatchNos={listed.map((l) => l.despatchNo)} incomplete={cutOff} />
          <Button
            variant="outline"
            disabled={listed.length === 0 || busy !== null}
            onClick={() => void exportAll()}
          >
            {busy === "export" ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            Export CSV
          </Button>
          <Button disabled={listed.length === 0 || busy !== null} onClick={() => void printList()}>
            {busy === "print" ? <Loader2Icon className="animate-spin" /> : <PrinterIcon />}
            Print list
          </Button>
        </div>
      </div>
      <ReportTable
        label="Shipped lines"
        rows={rows}
        columns={listColumns(show)}
        rowKey={(l) => String(l.despatchLineId)}
        empty="No shipped lines match."
      />
      {cutOff && printing === null && (
        <p className="text-muted-foreground text-xs" data-testid="lines-cut-off">
          Showing the first {LIMIT} lines. Narrow the filters to see the rest here; Print list and
          Export CSV take every line that matches.
        </p>
      )}
    </div>
  );
}

/** What shipped, a row per line, and whether it went early, on time or late (`SOPe018`). */
export function ShippedLinesView({ search, setSearch }: BolsViewProps) {
  const prices = useAccess().can("prices.view");
  // Staff who can't see prices get no values, so weight is all there is to show.
  const show = prices ? (search.show ?? "value") : "weight";

  const atom = RlOneClient.query("listDespatchHistory", {
    ...historyPayload(search),
    limit: LIMIT,
  });

  return (
    <div className="space-y-4">
      <PrintStyles page={REPORT_PAGE} />
      <PrintedFilters search={search} />
      <ListHead className="print:hidden">
        <FilterBar>
          <CustomerFilter search={search} setSearch={setSearch} />
          <DateFilter
            label="Shipped from"
            value={search.from}
            onChange={(from) => setSearch({ from })}
          />
          <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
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
      <QueryView atom={atom}>
        {(rows) => (
          <ShippedLines
            // Another search starts again: nothing fetched for the last one is kept.
            key={JSON.stringify(historyPayload(search))}
            listed={rows}
            search={search}
            show={show}
            prices={prices}
          />
        )}
      </QueryView>
    </div>
  );
}
