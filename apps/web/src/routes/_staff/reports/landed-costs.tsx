import type { IsoDate, LandedCost } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { DateFilter, FilterBar } from "@/components/filters";
import { PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { codeOf, OrderReportPage } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { ReportWarning } from "@/components/report/valuation-notes";
import { addDays, date, formatMoney, formatNumber, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { landedCostsAtom } from "@/rpc/supplier-invoices";

export const Route = createFileRoute("/_staff/reports/landed-costs")({
  validateSearch: searchParams({ from: string, to: string, supplier: string }),
  component: LandedCostsPage,
});

const bySupplier: ReportGrouping<LandedCost> = {
  key: (r) => r.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

const money = { numeric: true, format: formatMoney } as const;
/** What it came to over the PO price, as a share of the goods; null while nothing has come in, or with no rate. */
const addedPct = (r: LandedCost) =>
  r.goods !== null && r.goods > 0 && r.landed !== null
    ? Math.round(((r.landed - r.goods) / r.goods) * 1000) / 10
    : null;

/** On a US$ PO, say, saved without an exchange rate: what it cost in C$ is not known. */
const NO_RATE = "No rate";

/** "ZZ duty (ZZBROKER 1001); ZZ tariff (to be billed)". */
const chargesText = (r: LandedCost) =>
  r.charges
    .map((c) =>
      c.invoiceNo === null
        ? `${c.description} (to be billed)`
        : `${c.description} (${c.supplierCode} ${c.invoiceNo}${c.value === null ? ", no exchange rate" : ""})`,
    )
    .join("; ");

const columns: ReadonlyArray<ReportColumn<LandedCost>> = [
  { header: "Ordered", value: (r) => r.orderDate, cell: (r) => date(r.orderDate) },
  { header: "PO", value: (r) => r.poNo, cell: (r) => <PurchaseOrderLink poNo={r.poNo} /> },
  {
    header: "Jobs",
    value: (r) => r.jobNos.join(", "),
    cell: (r) => <OneLine className="max-w-40">{r.jobNos.join(", ")}</OneLine>,
  },
  {
    header: "Charges",
    value: chargesText,
    cell: (r) => (
      <OneLine fill className="min-w-48">
        {chargesText(r)}
      </OneLine>
    ),
    className: fillColumn,
  },
  { header: "Goods received", value: (r) => r.goods ?? NO_RATE, ...money, total: "sum" },
  {
    header: "Price difference",
    value: (r) => r.priceDifference ?? NO_RATE,
    ...money,
    total: "sum",
  },
  { header: "To be billed", value: (r) => r.expected ?? NO_RATE, ...money, total: "sum" },
  { header: "Billed", value: (r) => r.billed, ...money, total: "sum" },
  { header: "Landed", value: (r) => r.landed ?? NO_RATE, ...money, total: "sum" },
  { header: "Added", value: addedPct, numeric: true, format: (v) => `${v.toFixed(1)}%` },
];

/** What the C$ totals leave out, and how to put it right. */
function NoRateNote({ rows }: { readonly rows: ReadonlyArray<LandedCost> }) {
  const without = rows.filter((r) => r.noRate).length;
  if (without === 0) return null;
  return (
    <ReportWarning>
      {without === 1 ? "One purchase order is" : `${formatNumber(without)} purchase orders are`} in
      another currency, or {without === 1 ? "has" : "have"} a charge that is, with no exchange rate:
      not in the landed total. Enter the rate on the purchase order.
    </ReportWarning>
  );
}

/** Purchase orders with freight, duty, a tariff or another charge, and what their goods landed at. */
function LandedCostsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const from = (search.from ?? addDays(todayIso(), -90)) as IsoDate;
  const to = search.to as IsoDate | undefined;
  const supplierCode = codeOf(search.supplier);
  const atom = landedCostsAtom({ supplierCode, orderedFrom: from, orderedTo: to });
  return (
    <OrderReportPage
      title="Landed costs"
      description="Purchase orders with charges beside the goods: on the PO itself, and freight, duty and brokerage on any supplier's invoice that names it. Goods count at what was billed, and at the PO price until they are. In Canadian dollars, before tax."
      filename="landed-costs"
      atom={atom}
      summary={
        <QueryView atom={atom} loading={null}>
          {(rows) => <NoRateNote rows={rows} />}
        </QueryView>
      }
      columns={columns}
      rowKey={(r) => String(r.poNo)}
      groupBy={bySupplier}
      parameters={[
        ["Ordered", `${date(from)} to ${to ? date(to) : "today"}`],
        ["Supplier", supplierCode ?? "All"],
      ]}
      empty="No purchase order placed on these dates has a charge."
      filters={
        <FilterBar>
          <DateFilter
            label="Ordered from"
            value={from}
            onChange={(next) => setSearch({ from: next })}
          />
          <DateFilter label="Ordered to" value={to} onChange={(next) => setSearch({ to: next })} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </FilterBar>
      }
    />
  );
}
