import type { DespatchHistoryLine, DespatchTiming, IsoDate } from "@rl-one/domain";
import { StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, DespatchLink, OrderRef } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { useAccess } from "@/lib/access";
import { date, formatNumber, money, qty } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";
import { type BolsViewProps, CustomerFilter, positive } from "./bols-search";

const LIMIT = 500;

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

const baseColumns = (show: "value" | "weight"): ReadonlyArray<Column<DespatchHistoryLine>> => [
  { header: "Shipped", cell: (l) => date(l.despatchDate) },
  { header: "Due", priority: 2, cell: (l) => date(l.dueOn) },
  { header: "BOL", cell: (l) => <DespatchLink despatchNo={l.despatchNo} /> },
  {
    header: "Customer PO / order",
    priority: 1,
    cell: (l) => <OrderRef link orderNo={l.orderNo} lineNo={l.lineNo} customerPo={l.customerPo} />,
  },
  {
    header: "Customer",
    cell: (l) => (
      <span className="flex flex-col">
        <CustomerLink code={l.customerCode} />
        <span className="text-muted-foreground max-w-40 truncate text-xs">{l.customerName}</span>
      </span>
    ),
  },
  { header: "Customer ref", priority: 3, cell: (l) => l.customerRef || "—" },
  {
    header: "Item",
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
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  show === "weight"
    ? {
        header: "Weight (lb)",
        cell: (l) => (l.weight === null ? "—" : formatNumber(l.weight)),
        numeric: true,
      }
    : { header: "Value", cell: (l) => money(l.value), numeric: true },
  { header: "On time", cell: (l) => <Timing line={l} /> },
];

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

/** What shipped, a row per line, and whether it went early, on time or late (`SOPe018`). */
export function ShippedLinesView({ search, setSearch }: BolsViewProps) {
  const prices = useAccess().can("prices.view");
  // Staff who can't see prices get no values, so weight is all there is to show.
  const show = prices ? (search.show ?? "value") : "weight";

  const atom = RlOneClient.query("listDespatchHistory", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    ...(search.order ? { orderNo: search.order } : {}),
    ...(search.bol ? { despatchNo: search.bol } : {}),
    ...(search.style ? { styleNo: search.style } : {}),
    ...(search.late ? { lateOnly: true } : {}),
    ...(search.boughtIn ? { boughtInOnly: true } : {}),
    ...(search.sort ? { sort: search.sort } : {}),
    limit: LIMIT,
  });

  return (
    <div className="space-y-4">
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
      <QueryView atom={atom}>
        {(rows) => (
          <div className="space-y-3">
            <TimingSummary rows={rows} />
            <DataTable
              rows={rows}
              columns={baseColumns(show)}
              rowKey={(l) => l.despatchLineId}
              limit={LIMIT}
              empty="No shipped lines match."
            />
          </div>
        )}
      </QueryView>
    </div>
  );
}
