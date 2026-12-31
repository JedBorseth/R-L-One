import type { IsoDate, UnallocatedReceipt, UnbilledPurchaseCharge } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { SupplierFilter } from "@/components/account-filter";
import { DateFilter, FilterBar } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { codeOf, OrderReportPage } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { ReportFigure } from "@/components/report/stock-report";
import { cutText, ReportWarning } from "@/components/report/valuation-notes";
import { date, formatMoney, formatMoneyIn, formatNumber, qty, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { receivedNotInvoicedAtom, unbilledPurchaseChargesAtom } from "@/rpc/supplier-invoices";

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
  | "exchangeRate"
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
  exchangeRate: c.exchangeRate,
  homeValue: c.homeValue,
});

/** The accrual as at a day: its rows, and figures that cover every receipt line and charge. */
const accrualAtoms = (supplierCode: string | undefined, asOf: IsoDate) => {
  const accrual = Atom.make((get) =>
    AsyncResult.map(
      AsyncResult.all([
        get(receivedNotInvoicedAtom({ supplierCode, asOf })),
        get(unbilledPurchaseChargesAtom({ supplierCode, asOf })),
      ]),
      ([receipts, unbilled]) => {
        // A charge on a PO with nothing in is not owed yet.
        const charges = unbilled.filter((c) => c.received);
        // Each supplier's charges below its receipts.
        const rows: ReadonlyArray<Accrued> = [
          ...receipts.lines.map(ofReceipt),
          ...charges.map(ofCharge),
        ].sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
        return {
          rows,
          homeTotal: charges.reduce((sum, c) => sum + (c.homeValue ?? 0), receipts.homeTotal),
          listed: receipts.lines.length,
          receiptLines: receipts.lineCount,
          charges: charges.length,
          // At $0.00 though something is owed: the PO line has no price.
          noPrice: receipts.noPriceLines,
          noRate: receipts.noRateLines + charges.filter((c) => c.homeValue === null).length,
        };
      },
    ),
  );
  return { accrual, rows: Atom.make((get) => AsyncResult.map(get(accrual), (a) => a.rows)) };
};

/** On a US$ PO, say, saved without an exchange rate: what it owes in C$ is not known. */
const NO_RATE = "No rate";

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
    cell: (r) => formatMoneyIn(r.unallocatedValue, r),
    numeric: true,
  },
  {
    header: "Home value",
    value: (r) => r.homeValue ?? NO_RATE,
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
  const atoms = useMemo(() => accrualAtoms(supplierCode, asOf), [supplierCode, asOf]);

  return (
    <OrderReportPage
      title="Unallocated purchase receipts"
      description="Goods received that no supplier invoice covers yet, as at the day, valued at the PO price, and the charges on their purchase orders still to be billed."
      filename="unallocated-purchase-receipts"
      atom={atoms.rows}
      columns={columns}
      rowKey={(r) => r.key}
      groupBy={bySupplier}
      parameters={[
        ["As at", date(asOf)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      summary={
        <QueryView atom={atoms.accrual} loading={null}>
          {(accrual) => {
            const cut = cutText(accrual.listed, accrual.receiptLines, "receipt lines");
            return (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-8">
                  <ReportFigure label="Not invoiced (C$)" value={formatMoney(accrual.homeTotal)} />
                  <ReportFigure label="Receipt lines" value={qty(accrual.receiptLines)} />
                  {accrual.charges > 0 && (
                    <ReportFigure label="Charges to be billed" value={qty(accrual.charges)} />
                  )}
                </div>
                {cut && (
                  <ReportWarning>
                    {cut}, oldest first. The figures above cover all of them; the totals in the
                    table only what it lists. Pick a supplier to list the rest.
                  </ReportWarning>
                )}
                {accrual.noPrice > 0 && (
                  <ReportWarning>
                    {accrual.noPrice === 1
                      ? "1 receipt line has"
                      : `${qty(accrual.noPrice)} receipt lines have`}{" "}
                    no price on the PO, so {accrual.noPrice === 1 ? "it counts" : "they count"} as
                    $0.00 and the total is short by what {accrual.noPrice === 1 ? "it" : "they"}{" "}
                    cost. Put the price on the PO line.
                  </ReportWarning>
                )}
                {accrual.noRate > 0 && (
                  <ReportWarning>
                    {accrual.noRate === 1 ? "1 row is" : `${qty(accrual.noRate)} rows are`} on a PO
                    in another currency with no exchange rate, so the C$ total leaves{" "}
                    {accrual.noRate === 1 ? "it" : "them"} out. Set the rate on the PO.
                  </ReportWarning>
                )}
              </div>
            );
          }}
        </QueryView>
      }
      empty="Every receipt to this day is on a supplier invoice."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asOf} onChange={(next) => setSearch({ asOf: next })} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </FilterBar>
      }
    />
  );
}
