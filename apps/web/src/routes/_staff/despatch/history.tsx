import type { DespatchHistoryLine, DespatchTiming, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { CustomerLink, DespatchLink, OrderRef } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { date, formatNumber, money, qty } from "@/lib/format";
import { boolean, literal, number, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 500;

const historySearch = searchParams({
  customer: string,
  from: string,
  to: string,
  order: number,
  bol: number,
  style: string,
  late: boolean,
  boughtIn: boolean,
  /** Show each line's weight instead of its value. */
  show: literal(["value", "weight"] as const),
  sort: literal(["date", "note", "order"] as const),
});

export const Route = createFileRoute("/_staff/despatch/history")({
  validateSearch: historySearch,
  component: DespatchHistoryPage,
});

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
        <span className="font-mono text-xs">{l.partNo}</span>
        <span className="text-muted-foreground max-w-56 truncate text-xs">{l.description}</span>
      </span>
    ),
  },
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true },
  show === "weight"
    ? {
        header: "Weight (lb)",
        priority: 2,
        cell: (l) => (l.weight === null ? "—" : formatNumber(l.weight)),
        numeric: true,
      }
    : { header: "Value", priority: 2, cell: (l) => money(l.value), numeric: true },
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

function DespatchHistoryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const prices = useAccess().can("prices.view");
  const customerId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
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

  const toNumber = (value: string) => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };

  return (
    <Page
      title="Shipping history"
      description="What shipped, line by line, and whether it went early, on time or late."
    >
      <Section title="Shipped lines">
        <div className="space-y-4">
          <FilterBar>
            <div className="grid w-full gap-1.5 sm:w-64">
              <Label htmlFor={customerId}>Customer</Label>
              <CustomerPicker
                id={customerId}
                value={search.customer?.toUpperCase() ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </div>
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
              onChange={(order) => setSearch({ order: toNumber(order) })}
            />
            <SearchFilter
              label="BOL"
              placeholder="BOL number"
              className="grid w-full gap-1.5 sm:w-32"
              value={search.bol ? String(search.bol) : ""}
              onChange={(bol) => setSearch({ bol: toNumber(bol) })}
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
      </Section>
    </Page>
  );
}
