import { carriedOver, notOnTimeText, type OnTimeDelivery, type OnTimeResult } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerFilter } from "@/components/account-filter";
import { StatusBadge, type Tone } from "@/components/app/page";
import { OnTimeShare } from "@/components/despatch/on-time-share";
import { DateFilter, FilterBar } from "@/components/filters";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { codeOf, OrderReportPage } from "@/components/report/order-report";
import { rangeText, reportRange } from "@/components/report/production-filters";
import { type ReportColumn, type ReportGrouping, whyColumn } from "@/components/report/report";
import { date, formatInteger, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { day, searchParams, string } from "@/lib/search-params";
import { onTimeDeliveriesQuery } from "@/rpc/dashboard";

export const Route = createFileRoute("/_staff/reports/on-time-shipping")({
  validateSearch: searchParams({ from: day, to: day, customer: string }),
  component: OnTimeShippingPage,
});

type Line = OnTimeDelivery;

/** How each result reads, those against us first. */
const results: Record<OnTimeResult, { order: number; label: string; tone: Tone }> = {
  not_shipped: { order: 1, label: "Late, not all shipped", tone: "critical" },
  late: { order: 2, label: "Late", tone: "critical" },
  not_delivered: { order: 3, label: "Not delivered", tone: "warning" },
  on_time: { order: 4, label: "On time", tone: "success" },
};

const daysOff = ({ daysLate }: Line) =>
  daysLate === null || daysLate === 0
    ? ""
    : `${Math.abs(daysLate)} ${Math.abs(daysLate) === 1 ? "day" : "days"} ${daysLate > 0 ? "late" : "early"}`;

/** What keeps it from being on time; the BOL is named when it is not the row's own. */
const whyText = ({ why, despatchNo, toShip }: Line) => {
  if (why) {
    const text = notOnTimeText(why);
    return why.despatchNo === despatchNo ? text : `BOL ${why.despatchNo}: ${text}`;
  }
  return toShip > 0 ? `${formatNumber(toShip)} still to ship` : "";
};

/** On a tight screen Why goes under the result first, then To ship and Call-off go. */
const columns: ReadonlyArray<ReportColumn<Line>> = [
  {
    header: "Order",
    value: orderNumber,
    cell: (l) => <OrderLink orderNo={l.orderNo}>{orderNumber(l)}</OrderLink>,
  },
  { header: "Call-off", value: (l) => l.callOffSeq, priority: 3 },
  { header: "Customer PO", value: (l) => l.customerPo, className: "max-w-32 truncate" },
  {
    header: "Code",
    value: (l) => l.customerCode,
    cell: (l) => <CustomerLink code={l.customerCode} />,
    priority: 2,
  },
  { header: "Customer", value: (l) => l.customerName, className: "max-w-48 truncate" },
  { header: "Item", value: (l) => l.partNo, priority: 1 },
  {
    header: "Description",
    value: (l) => l.description,
    className: "max-w-48 truncate",
    priority: 3,
  },
  { header: "Due", value: (l) => l.dueOn, cell: (l) => date(l.dueOn) },
  { header: "Last shipped", value: (l) => l.shippedOn, cell: (l) => date(l.shippedOn) },
  {
    header: "BOL",
    value: (l) => l.despatchNo,
    cell: (l) => (l.despatchNo === null ? "—" : <DespatchLink despatchNo={l.despatchNo} />),
    priority: 1,
  },
  {
    header: "Delivered",
    value: (l) => l.deliveredOn,
    cell: (l) => date(l.deliveredOn),
  },
  {
    header: "To ship",
    value: (l) => (l.toShip > 0 ? l.toShip : null),
    numeric: true,
    format: formatNumber,
    priority: 3,
  },
  {
    header: "Result",
    value: (l) => results[l.result].label,
    cell: (l) => <StatusBadge tone={results[l.result].tone}>{results[l.result].label}</StatusBadge>,
  },
  { header: "Off by", value: daysOff },
  whyColumn(whyText, "Result"),
];

const byResult: ReportGrouping<Line> = {
  key: (l) => String(results[l.result].order),
  label: (rows) => `${results[rows[0]!.result].label} (${formatInteger(rows.length)})`,
};

/** What the dashboard's On-time shipping counts, a row each (docs/sales.md, "On time"). */
function OnTimeShippingPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const { from, to } = reportRange(search);
  const customerCode = codeOf(search.customer);
  const atom = onTimeDeliveriesQuery({ from, to, ...(customerCode ? { customerCode } : {}) });

  return (
    <OrderReportPage
      title="On-time shipping"
      description="Each order line, or call-off of one, last shipped on these dates, and each one late now with some still to ship: every one once, as the dashboard counts them."
      filename="on-time-shipping"
      atom={atom}
      columns={columns}
      rowKey={(l) => `${l.salesOrderLineId}-${l.callOffId ?? 0}`}
      groupBy={byResult}
      parameters={[
        ["Shipped", rangeText(search)],
        ["Customer", customerCode ?? "All"],
      ]}
      filters={
        <FilterBar>
          <DateFilter
            label="Shipped from"
            value={from}
            onChange={(value) => setSearch({ from: value })}
          />
          <DateFilter label="To" value={to} onChange={(value) => setSearch({ to: value })} />
          <PeriodFilter from={from} to={to} onChange={setSearch} />
          <CustomerFilter
            value={search.customer}
            onChange={(customer) => setSearch({ customer })}
          />
        </FilterBar>
      }
      summary={
        <QueryView atom={atom} loading={null}>
          {(rows) => (
            <OnTimeShare
              onTime={rows.filter((l) => l.result === "on_time").length}
              counted={rows.length}
              carriedOver={rows.filter((l) => carriedOver(l, from)).length}
              from={from}
              to={to}
              {...(rows.length > 0 ? { ahead: "Listed below is what is late now." } : {})}
            />
          )}
        </QueryView>
      }
      empty="Nothing shipped on these dates, and nothing is late."
    />
  );
}
