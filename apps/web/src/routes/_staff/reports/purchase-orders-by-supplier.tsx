import type { PurchaseOrderBookLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { CheckboxFilter } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { poColumns as c, codeOf, PO_TOTALS_NOTE, poKey } from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { bySupplier } from "@/components/report/report-columns";
import {
  DateRangeFilter,
  dayFilename,
  rangeText,
  reportRange,
} from "@/components/report/report-filters";
import { purchaseOrderNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { formatNumber } from "@/lib/format";
import { boolean, day, searchParams, string } from "@/lib/search-params";
import { countWord } from "@/lib/units";
import { purchaseOrderReportQuery } from "@/rpc/order-reports";

export const Route = createFileRoute("/_staff/reports/purchase-orders-by-supplier")({
  validateSearch: searchParams({ from: day, to: day, supplier: string, outstanding: boolean }),
  component: PurchaseOrdersBySupplierPage,
});

/** OrderlineBOX's P/Orders by Supplier (PCKp040). */
function PurchaseOrdersBySupplierPage() {
  const { search, setSearch, field, tick } = useReportSearch(Route);
  const showCosts = useAccess().can("costs.view");

  const range = reportRange(search);
  const supplierCode = codeOf(search.supplier);
  const atom = purchaseOrderReportQuery({
    dateBasis: "ordered",
    ...range,
    ...(supplierCode ? { supplierCode } : {}),
    ...(search.outstanding ? { outstandingOnly: true } : {}),
  });

  // The unit is beside the quantity on screen, where a column of its own took the room of what was
  // ordered when and what came in. Where there isn't room it goes before any of those, into the
  // tooltip. A long part number and the description take a second line, which leaves the price its
  // room on a laptop.
  const columns: ReadonlyArray<ReportColumn<PurchaseOrderBookLine>> = [
    c.ordered,
    c.po,
    c.due,
    { ...c.part, manyLines: true, className: "min-w-36" },
    {
      ...c.description,
      className: "",
      cell: (l) => <OneLine className="max-w-56">{l.description}</OneLine>,
    },
    {
      ...c.quantity,
      priority: "phone",
      cell: (l) => (
        <span title={`${formatNumber(l.quantity)} ${countWord(l.unitCode, l.quantity)}`}>
          {formatNumber(l.quantity)}
          <span data-aside="note" className="text-muted-foreground">
            {" "}
            {countWord(l.unitCode, l.quantity)}
          </span>
        </span>
      ),
    },
    c.received,
    c.outstanding,
    { ...c.unit, offScreen: true },
    ...(showCosts ? [c.price, c.pricePer, c.discount, c.value, c.currency] : []),
    c.status,
  ];

  return (
    <ReportPage
      title="Purchase orders by supplier"
      description={`Purchase order lines placed over the dates, per supplier. Cancelled lines are left out.${showCosts ? ` ${PO_TOTALS_NOTE}` : ""}`}
      filename={dayFilename("purchase-orders-by-supplier")}
      atom={atom}
      content={(rows) => ({
        rows,
        columns,
        rowKey: poKey,
        notes: showCosts ? purchaseOrderNotes(rows) : [],
        groupBy: bySupplier,
        empty: "No purchase order lines were placed on these dates.",
      })}
      parameters={[
        ["Ordered", rangeText(range)],
        ["Supplier", supplierCode ?? "All"],
        ...(search.outstanding ? [["Lines", "Outstanding only"] as const] : []),
      ]}
      filters={
        <>
          <DateRangeFilter label="Ordered" range={range} onChange={setSearch} />
          <SupplierFilter {...field("supplier")} />
          <CheckboxFilter label="Outstanding only" {...tick("outstanding")} />
        </>
      }
    />
  );
}
