import type { IsoDate, UnallocatedReceipt, UnbilledPurchaseCharge } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { DateFilter, FilterBar } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { CodeFilter, codeOf, OrderReportPage } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { date, formatMoney, formatNumber, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { unallocatedReceiptsAtom, unbilledPurchaseChargesAtom } from "@/rpc/supplier-invoices";

const unallocatedSearch = searchParams({ asOf: string, supplier: string });

export const Route = createFileRoute("/_staff/reports/unallocated-purchase-receipts")({
  validateSearch: unallocatedSearch,
  component: UnallocatedPurchaseReceiptsPage,
});

/** A receipt line not invoiced yet, or a charge on a PO that has come in. */
type Accrued = Pick<
  UnallocatedReceipt,
  | "supplierAdviceNo"
  | "supplierCode"
  | "supplierName"
  | "poNo"
  | "partNo"
  | "description"
  | "unitCode"
  | "unallocatedValue"
  | "currencyCode"
  | "homeValue"
> & {
  readonly key: string;
  /** Quantities are null on a charge. */
  readonly receivedQty: number | null;
  readonly allocatedQty: number | null;
  readonly unallocatedQty: number | null;
  /** Null on a charge. */
  readonly receipt: Pick<UnallocatedReceipt, "grnNo" | "lineNo" | "receivedOn"> | null;
};

const ofReceipt = (r: UnallocatedReceipt): Accrued => ({
  ...r,
  key: String(r.grnLineId),
  receipt: { grnNo: r.grnNo, lineNo: r.lineNo, receivedOn: r.receivedOn },
});
const ofCharge = (c: UnbilledPurchaseCharge): Accrued => ({
  key: `charge-${c.id}`,
  receipt: null,
  supplierAdviceNo: "",
  supplierCode: c.supplierCode,
  supplierName: c.supplierName,
  poNo: c.poNo,
  partNo: null,
  description: `Charge: ${c.description}`,
  receivedQty: null,
  allocatedQty: null,
  unallocatedQty: null,
  unitCode: "",
  unallocatedValue: c.value,
  currencyCode: c.currencyCode,
  homeValue: c.homeValue,
});

const accruedAtom = (supplierCode: string | undefined, asOf: IsoDate) =>
  Atom.make((get) =>
    AsyncResult.map(
      AsyncResult.all([
        get(unallocatedReceiptsAtom({ supplierCode, asOf })),
        get(unbilledPurchaseChargesAtom({ supplierCode, asOf })),
      ]),
      ([receipts, charges]): ReadonlyArray<Accrued> =>
        // Each supplier's charges below its receipts. One on a PO with nothing in is not owed yet.
        [...receipts.map(ofReceipt), ...charges.filter((c) => c.received).map(ofCharge)].sort(
          (a, b) => a.supplierCode.localeCompare(b.supplierCode),
        ),
    ),
  );

const bySupplier: ReportGrouping<Accrued> = {
  key: (r) => r.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

const columns: ReadonlyArray<ReportColumn<Accrued>> = [
  {
    header: "Received",
    value: (r) => r.receipt?.receivedOn ?? "",
    cell: (r) => (r.receipt ? date(r.receipt.receivedOn) : ""),
  },
  {
    header: "GRN",
    value: (r) => r.receipt?.grnNo ?? "",
    cell: (r) => (r.receipt ? <GoodsReceiptLink grnNo={r.receipt.grnNo} /> : ""),
  },
  {
    header: "PO / line",
    value: (r) => (r.receipt ? `${r.poNo}/${r.receipt.lineNo}` : r.poNo),
    cell: (r) => (
      <PurchaseOrderLink poNo={r.poNo}>
        {r.receipt ? `${r.poNo}/${r.receipt.lineNo}` : r.poNo}
      </PurchaseOrderLink>
    ),
  },
  { header: "Advice no.", value: (r) => r.supplierAdviceNo },
  { header: "Part", value: (r) => r.partNo ?? "" },
  { header: "Description", value: (r) => r.description, className: "max-w-xs truncate" },
  { header: "Received qty", value: (r) => r.receivedQty, format: formatNumber, numeric: true },
  { header: "Invoiced qty", value: (r) => r.allocatedQty, format: formatNumber, numeric: true },
  { header: "Not invoiced", value: (r) => r.unallocatedQty, format: formatNumber, numeric: true },
  { header: "Unit", value: (r) => r.unitCode },
  {
    header: "Value",
    value: (r) => r.unallocatedValue,
    cell: (r) => `${formatMoney(r.unallocatedValue)} ${r.currencyCode}`,
    numeric: true,
  },
  {
    header: "Home value",
    value: (r) => r.homeValue,
    format: (v) => formatMoney(v),
    numeric: true,
    total: "sum",
  },
];

/**
 * OrderlineBOX's Unallocated Purchase Receipts (`PCKp066`): goods received that no supplier
 * invoice covers yet, as at a day, per supplier, and the charges on their POs no invoice bills:
 * the goods-received-not-invoiced accrual.
 */
function UnallocatedPurchaseReceiptsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const asOf = (search.asOf ?? todayIso()) as IsoDate;
  const supplierCode = codeOf(search.supplier);
  const atom = useMemo(() => accruedAtom(supplierCode, asOf), [supplierCode, asOf]);

  return (
    <OrderReportPage
      title="Unallocated purchase receipts"
      description="Goods received that no supplier invoice covers yet, as at the day, valued at the PO price, and the charges on their purchase orders still to be billed."
      filename="unallocated-purchase-receipts"
      atom={atom}
      columns={columns}
      rowKey={(r) => r.key}
      groupBy={bySupplier}
      parameters={[
        ["As at", date(asOf)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      empty="Every receipt to this day is on a supplier invoice."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asOf} onChange={(next) => setSearch({ asOf: next })} />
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
