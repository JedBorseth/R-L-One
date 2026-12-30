import type { IsoDate, LandedCost } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { DateFilter, FilterBar } from "@/components/filters";
import { PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { CodeFilter, codeOf, OrderReportPage } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { addDays, date, formatMoney, todayIso } from "@/lib/format";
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
/** Charges as a share of the goods; null while nothing has come in. */
const addedPct = (r: LandedCost) =>
  r.goods > 0 ? Math.round(((r.expected + r.billed) / r.goods) * 1000) / 10 : null;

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
  { header: "Goods received", value: (r) => r.goods, ...money, total: "sum" },
  { header: "To be billed", value: (r) => r.expected, ...money, total: "sum" },
  { header: "Billed", value: (r) => r.billed, ...money, total: "sum" },
  { header: "Landed", value: (r) => r.landed, ...money, total: "sum" },
  { header: "Added", value: addedPct, numeric: true, format: (v) => `${v.toFixed(1)}%` },
];

/** Purchase orders with freight, duty, a tariff or another charge, and what their goods landed at. */
function LandedCostsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const from = (search.from ?? addDays(todayIso(), -90)) as IsoDate;
  const to = search.to as IsoDate | undefined;
  const supplierCode = codeOf(search.supplier);
  return (
    <OrderReportPage
      title="Landed costs"
      description="Purchase orders with charges beside the goods: on the PO itself, and freight, duty and brokerage on any supplier's invoice that names it. In Canadian dollars, before tax."
      filename="landed-costs"
      atom={landedCostsAtom({ supplierCode, orderedFrom: from, orderedTo: to })}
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
          <CodeFilter
            label="Supplier"
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </FilterBar>
      }
    />
  );
}
