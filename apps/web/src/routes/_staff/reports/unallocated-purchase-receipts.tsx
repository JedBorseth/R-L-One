import {
  type BilledNotReceivedLine,
  type IsoDate,
  type UnallocatedReceipt,
  type UnbilledPurchaseCharge,
  unitCount,
} from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { SupplierFilter } from "@/components/account-filter";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { codeOf, OrderReportPage } from "@/components/report/order-report";
import { type ReportColumn, type ReportGrouping, sumKnown } from "@/components/report/report";
import { noExchangeRateNotes, type ReportNote } from "@/components/report/report-notes";
import { ReportFigure } from "@/components/report/stock-report";
import { cutText } from "@/components/report/valuation-notes";
import { boardSize } from "@/components/stock/part-no";
import { date, formatMoney, formatNumber, qty, todayIso } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { purchaseLineText } from "@/lib/units";
import {
  billedNotReceivedAtom,
  receivedNotInvoicedAtom,
  unbilledPurchaseChargesAtom,
} from "@/rpc/supplier-invoices";

/** Received and on no supplier invoice, or on one and not received. */
const kinds = ["received", "invoiced"] as const;
type Kind = (typeof kinds)[number];
const kindLabels: Record<Kind, string> = {
  received: "Received, not invoiced",
  invoiced: "Invoiced, not received",
};

const unallocatedSearch = searchParams({
  asOf: day,
  supplier: string,
  /** Both when left out. */
  show: literal(kinds),
});

export const Route = createFileRoute("/_staff/reports/unallocated-purchase-receipts")({
  validateSearch: unallocatedSearch,
  component: UnallocatedPurchaseReceiptsPage,
});

/**
 * A receipt line not invoiced yet or a charge on a PO that has come in; or goods of a PO line on
 * an invoice and not here.
 */
type Unmatched = Pick<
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
  readonly kind: Kind;
  /** Quantities are null on a charge. */
  readonly receivedQty: number | null;
  readonly allocatedQty: number | null;
  readonly unallocatedQty: number | null;
  /** Billed and not here; null on goods that came. */
  readonly notReceivedQty: number | null;
  readonly lineNo: number | null;
  /** The supplier invoices that billed goods not here. */
  readonly invoices: BilledNotReceivedLine["invoices"];
  /** Null on a charge and on goods not here. */
  readonly receipt: Pick<UnallocatedReceipt, "grnNo" | "lineNo" | "receivedOn"> | null;
};

const ofReceipt = (r: UnallocatedReceipt): Unmatched => ({
  ...r,
  kind: "received",
  notReceivedQty: null,
  invoices: [],
  key: String(r.grnLineId),
  receipt: { grnNo: r.grnNo, lineNo: r.lineNo, receivedOn: r.receivedOn },
});
const ofBilled = (b: BilledNotReceivedLine): Unmatched => ({
  ...b,
  kind: "invoiced",
  key: `billed-${b.kind}-${b.poLineId}-${b.returnId ?? ""}`,
  description:
    b.kind === "returned"
      ? `Sent back, not credited yet: ${purchaseLineText(b)}`
      : purchaseLineText(b),
  receipt: null,
  supplierAdviceNo: "",
  receivedQty: null,
  allocatedQty: null,
  unallocatedQty: null,
  notReceivedQty: b.quantity,
  unallocatedValue: b.value,
});
const ofCharge = (c: UnbilledPurchaseCharge): Unmatched => ({
  kind: "received",
  notReceivedQty: null,
  invoices: [],
  lineNo: null,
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

/** Both as at a day: the rows, and figures that cover every line and charge. */
const unmatchedAtoms = (
  supplierCode: string | undefined,
  asOf: IsoDate,
  show: Kind | undefined,
) => {
  const accrual = Atom.make((get) =>
    AsyncResult.map(
      AsyncResult.all([
        get(receivedNotInvoicedAtom({ supplierCode, asOf })),
        get(unbilledPurchaseChargesAtom({ supplierCode, asOf })),
        get(billedNotReceivedAtom({ supplierCode, asOf })),
      ]),
      ([receipts, unbilled, billed]) => {
        // A charge on a PO with nothing in is not owed yet.
        const charges = unbilled.filter((c) => c.received);
        // Each supplier's charges below its receipts.
        const bySupplierCode = (a: Unmatched, b: Unmatched) =>
          a.supplierCode.localeCompare(b.supplierCode);
        const rows: ReadonlyArray<Unmatched> = [
          ...(show === "invoiced"
            ? []
            : [...receipts.lines.map(ofReceipt), ...charges.map(ofCharge)].sort(bySupplierCode)),
          ...(show === "received" ? [] : billed.lines.map(ofBilled).sort(bySupplierCode)),
        ];
        return {
          rows,
          homeTotal: charges.reduce((sum, c) => sum + (c.homeValue ?? 0), receipts.homeTotal),
          listed: receipts.lines.length,
          receiptLines: receipts.lineCount,
          charges: charges.length,
          // At $0.00 though something is owed: the PO line has no price.
          noPrice: receipts.noPriceLines,
          billedTotal: billed.homeTotal,
          billedListed: billed.lines.length,
          billedLines: billed.lineCount,
          noRate:
            receipts.noRateLines +
            charges.filter((c) => c.homeValue === null).length +
            billed.noRateLines,
        };
      },
    ),
  );
  return {
    accrual,
    rows: Atom.make((get) => AsyncResult.map(get(accrual), (a) => a.rows)),
    notes: Atom.make((get) => AsyncResult.map(get(accrual), notesOf)),
  };
};

/** What the figures and the table's totals leave out. */
const notesOf = (accrual: {
  readonly listed: number;
  readonly receiptLines: number;
  readonly billedListed: number;
  readonly billedLines: number;
  readonly noPrice: number;
  readonly noRate: number;
}): ReadonlyArray<ReportNote> => {
  const cut =
    cutText(accrual.listed, accrual.receiptLines, "receipt lines") ??
    cutText(accrual.billedListed, accrual.billedLines, "invoiced lines");
  const one = accrual.noPrice === 1;
  return [
    ...(cut
      ? [
          {
            text: `${cut}, oldest first. The figures above cover all of them; the totals in the table only what it lists. Pick a supplier to list the rest.`,
          },
        ]
      : []),
    ...(accrual.noPrice > 0
      ? [
          {
            text: `${one ? "1 receipt line has" : `${qty(accrual.noPrice)} receipt lines have`} no price on the PO, so ${one ? "it counts" : "they count"} as $0.00 and the total is short by what ${one ? "it costs" : "they cost"}. Put the price on the PO line.`,
          },
        ]
      : []),
    ...noExchangeRateNotes(accrual.noRate, ["row", "rows"]),
  ];
};

/** On a US$ PO, say, saved without an exchange rate: what it owes in C$ is not known. */
const NO_RATE = "No rate";

/** What came and is not billed first, then what is billed and did not come, by supplier. */
const bySupplier: ReportGrouping<Unmatched> = {
  key: (r) => `${kinds.indexOf(r.kind)} ${r.supplierCode}`,
  label: (rows) =>
    `${kindLabels[rows[0]!.kind]}: ${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

/** Money owed and money billed ahead are not added together. */
const sameKindTotal = (rows: ReadonlyArray<Unmatched>) =>
  rows.every((r) => r.kind === rows[0]?.kind) ? sumKnown(rows, (r) => r.homeValue) : null;

const lineOf = (r: Unmatched) => (r.lineNo === null ? r.poNo : `${r.poNo}/${r.lineNo}`);

const columns: ReadonlyArray<ReportColumn<Unmatched>> = [
  { header: "Unmatched", value: (r) => kindLabels[r.kind], priority: 3 },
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
    value: lineOf,
    cell: (r) => <PurchaseOrderLink poNo={r.poNo}>{lineOf(r)}</PurchaseOrderLink>,
  },
  {
    header: "Supplier invoice",
    value: (r) => r.invoices.map((i) => i.invoiceNo).join(" "),
    cell: (r) => (
      <span className="space-x-1">
        {r.invoices.map((i) => (
          <Link
            key={i.id}
            to="/supplier-invoices/$id"
            params={{ id: String(i.id) }}
            className="underline-offset-4 hover:underline"
          >
            {i.invoiceNo}
          </Link>
        ))}
      </span>
    ),
  },
  { header: "Advice no.", value: (r) => r.supplierAdviceNo, priority: 3 },
  {
    header: "Part",
    value: (r) => r.partNo ?? "",
    cell: (r) => boardSize(r.partNo) ?? r.partNo ?? "",
    priority: 2,
    // On a second line where it is long: the quantity received has its room on a laptop.
    manyLines: true,
    className: "min-w-28 min-[1800px]:min-w-40",
  },
  {
    header: "Description",
    value: (r) => r.description,
    cell: (r) => <OneLine className="max-w-xs">{r.description}</OneLine>,
    priority: 1,
  },
  {
    header: "Received qty",
    value: (r) => r.receivedQty,
    format: formatNumber,
    numeric: true,
    priority: 2,
  },
  {
    header: "Invoiced qty",
    value: (r) => r.allocatedQty,
    format: formatNumber,
    numeric: true,
    priority: 2,
  },
  { header: "Not invoiced", value: (r) => r.unallocatedQty, format: formatNumber, numeric: true },
  { header: "Not received", value: (r) => r.notReceivedQty, format: formatNumber, numeric: true },
  { header: "Unit", value: (r) => r.unitCode, cell: (r) => unitCount(r.unitCode), priority: 2 },
  {
    header: "Value",
    value: (r) => r.unallocatedValue,
    cell: (r) => moneyIn(r.unallocatedValue, r),
    numeric: true,
  },
  {
    header: "Home value",
    value: (r) => r.homeValue ?? NO_RATE,
    format: (v) => formatMoney(v),
    numeric: true,
    total: sameKindTotal,
  },
];

/**
 * OrderlineBOX's Unallocated Purchase Receipts (`PCKp066`): goods received that no supplier
 * invoice covers yet, as at a day, per supplier, and the charges on their POs no invoice bills:
 * the goods-received-not-invoiced accrual. With them the other way round, which it never listed:
 * goods billed that did not come, or went back and are not credited yet.
 */
function UnallocatedPurchaseReceiptsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const asOf = (search.asOf ?? todayIso()) as IsoDate;
  const supplierCode = codeOf(search.supplier);
  const { show } = search;
  const atoms = useMemo(() => unmatchedAtoms(supplierCode, asOf, show), [supplierCode, asOf, show]);

  return (
    <OrderReportPage
      title="Unmatched receipts and supplier invoices"
      description="As at the day: goods received that no supplier invoice covers yet, valued at the PO price, with the charges on their purchase orders still to be billed; and goods suppliers invoiced that have not come, or went back and are not credited yet, as they were billed."
      filename="unmatched-receipts-and-invoices"
      atom={atoms.rows}
      columns={columns}
      rowKey={(r) => r.key}
      groupBy={bySupplier}
      parameters={[
        ["As at", date(asOf)],
        ["Supplier", supplierCode ?? "All"],
        ["Show", show === undefined ? "Both" : kindLabels[show]],
      ]}
      summary={
        <QueryView atom={atoms.accrual} loading={null}>
          {(accrual) => (
            <div className="flex flex-wrap gap-8">
              <ReportFigure
                label="Received, not invoiced (C$)"
                value={formatMoney(accrual.homeTotal)}
              />
              <ReportFigure label="Receipt lines" value={qty(accrual.receiptLines)} />
              {accrual.charges > 0 && (
                <ReportFigure label="Charges to be billed" value={qty(accrual.charges)} />
              )}
              <ReportFigure
                label="Invoiced, not received (C$)"
                value={formatMoney(accrual.billedTotal)}
              />
              <ReportFigure label="PO lines" value={qty(accrual.billedLines)} />
            </div>
          )}
        </QueryView>
      }
      notesFrom={atoms.notes}
      empty="Everything received to this day is invoiced, and everything invoiced has come."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asOf} onChange={(next) => setSearch({ asOf: next })} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
          <SelectFilter
            label="Show"
            allLabel="Both"
            value={show}
            options={kinds.map((kind) => [kind, kindLabels[kind]] as const)}
            onChange={(next) => setSearch({ show: next })}
          />
        </FilterBar>
      }
    />
  );
}
