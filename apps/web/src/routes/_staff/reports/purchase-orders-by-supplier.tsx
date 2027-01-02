import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { CheckboxFilter, DateFilter, FilterBar } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import {
  poColumns as c,
  codeOf,
  OrderReportPage,
  PO_TOTALS_NOTE,
  poKey,
  rangeText,
} from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { purchaseOrderNotes } from "@/components/report/report-notes";
import { useAccess } from "@/lib/access";
import { todayIso } from "@/lib/format";
import { boolean, day, searchParams, string } from "@/lib/search-params";
import { purchaseOrderReportQuery } from "@/rpc/order-reports";

const bySupplierSearch = searchParams({
  from: day,
  to: day,
  supplier: string,
  outstanding: boolean,
});

export const Route = createFileRoute("/_staff/reports/purchase-orders-by-supplier")({
  validateSearch: bySupplierSearch,
  component: PurchaseOrdersBySupplierPage,
});

const bySupplier: ReportGrouping<PurchaseOrderBookLine> = {
  key: (l) => l.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

/** The range by default: the first of this month to today, as the production reports. */
const rangeOf = (search: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}) => {
  const today = todayIso();
  return {
    from: (search.from ?? `${today.slice(0, 8)}01`) as IsoDate,
    to: (search.to ?? today) as IsoDate,
  };
};

/**
 * OrderlineBOX's P/Orders by Supplier (PCKp040): the PO lines placed over a date range,
 * per supplier with a subtotal, optionally only those still outstanding.
 */
function PurchaseOrdersBySupplierPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showCosts = useAccess().can("costs.view");

  const { from, to } = rangeOf(search);
  const supplierCode = codeOf(search.supplier);
  const atom = purchaseOrderReportQuery({
    dateBasis: "ordered",
    from,
    to,
    ...(supplierCode ? { supplierCode } : {}),
    ...(search.outstanding ? { outstandingOnly: true } : {}),
  });

  // How much was bought, in what and for how much: the order date, what came in and the status
  // go first where there isn't room.
  const columns: ReadonlyArray<ReportColumn<PurchaseOrderBookLine>> = [
    c.ordered,
    c.po,
    c.due,
    c.part,
    c.description,
    { ...c.quantity, priority: "phone" },
    c.received,
    c.outstanding,
    { ...c.unit, priority: "phone" },
    ...(showCosts
      ? [{ ...c.price, priority: "phone" as const }, c.pricePer, c.discount, c.value, c.currency]
      : []),
    c.status,
  ];

  return (
    <OrderReportPage
      title="Purchase orders by supplier"
      description={`Purchase order lines placed over the dates, per supplier. Cancelled lines are left out.${showCosts ? ` ${PO_TOTALS_NOTE}` : ""}`}
      filename="purchase-orders-by-supplier"
      atom={atom}
      columns={columns}
      rowKey={poKey}
      {...(showCosts ? { notes: purchaseOrderNotes } : {})}
      groupBy={bySupplier}
      parameters={[
        ["Ordered", rangeText(from, to)],
        ["Supplier", supplierCode ?? "All"],
        ...(search.outstanding ? [["Lines", "Outstanding only"] as const] : []),
      ]}
      empty="No purchase order lines were placed on these dates."
      filters={
        <FilterBar>
          <DateFilter
            label="Ordered from"
            value={from}
            onChange={(next) => setSearch({ from: next })}
          />
          <DateFilter label="Ordered to" value={to} onChange={(next) => setSearch({ to: next })} />
          <PeriodFilter from={from} to={to} onChange={setSearch} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
          <CheckboxFilter
            label="Outstanding only"
            checked={search.outstanding ?? false}
            onChange={(checked) => setSearch({ outstanding: checked || undefined })}
          />
        </FilterBar>
      }
    />
  );
}
