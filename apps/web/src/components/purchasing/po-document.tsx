import { useAtomValue } from "@effect/atom-react";
import {
  type CompanySettings,
  combinationText,
  LB_PER_TON,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type Supplier,
  type SupplierAddress,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import {
  AddressBlock,
  type AddressLike,
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { boardSize } from "@/components/stock/part-no";
import { formatDate, formatNumber } from "@/lib/format";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";
import { formatAmount } from "./po-meta";
import { EnclosedFiles, toolingLineText } from "./tooling-po";

/**
 * The purchase order as the supplier gets it: who it is from and to, where to deliver, and
 * each line still wanted with its quantity, due date and price. Cancelled lines are left off.
 * Prices print only for staff who can see costs (the server blanks them otherwise). A board
 * line prints its linerboard combination under the grade and sheet size. A board order prints
 * on one page (`onePage`, with `DOCKET_PAGE`), as OrderlineBOX's does.
 */

/** Where the order goes: the PO's order address, else the supplier's own. */
export const orderAddress = (
  order: PurchaseOrder,
  supplier: Supplier | null,
  addresses: ReadonlyArray<SupplierAddress>,
): AddressLike => {
  const a = addresses.find((x) => x.id === order.supplierAddressId);
  if (a) {
    return {
      name: a.name || order.supplierName,
      lines: a.addressLines,
      city: a.city,
      region: a.region,
      postcode: a.postcode,
      country: a.country,
      phone: a.phone,
    };
  }
  return {
    name: order.supplierName,
    lines: supplier?.addressLines ?? [],
    city: supplier?.city ?? "",
    region: supplier?.region ?? "",
    postcode: supplier?.postcode ?? "",
    country: supplier?.country ?? "CA",
    phone: supplier?.phone ?? "",
  };
};

export const companyAddress = (company: CompanySettings | null): AddressLike => ({
  name: company?.name || "RL Packaging",
  lines: company?.addressLines ?? [],
  city: company?.city ?? "",
  region: company?.region ?? "",
  postcode: company?.postcode ?? "",
  country: company?.country ?? "CA",
  phone: company?.phone ?? "",
});

const priceBasisText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf"
    ? "/ MSF"
    : line.priceBasis === "per_ton"
      ? "/ ton"
      : `/ ${line.unitCode || "unit"}`;

/** A line's quantity as ordered: sheets, pounds (and tons) for rolls, else units. */
const quantityText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_ton"
    ? `${formatNumber(line.quantity)} lb (${formatNumber(line.quantity / LB_PER_TON)} t)`
    : `${formatNumber(line.quantity)} ${line.priceBasis === "per_msf" ? "sheets" : line.unitCode}`;

export function PurchaseOrderDocument({
  order,
  supplier,
  addresses,
  company,
  onePage = false,
}: {
  readonly order: PurchaseOrder;
  readonly supplier: Supplier | null;
  readonly addresses: ReadonlyArray<SupplierAddress>;
  readonly company: CompanySettings | null;
  readonly onePage?: boolean;
}) {
  const lines = order.lines.filter((l) => l.status !== "cancelled");
  const showPrices = order.totalValue !== null;
  const from = companyAddress(company);
  return (
    <PrintSheet
      label={`Purchase order ${order.poNo}`}
      className="space-y-4 text-[12px]"
      onePage={onePage}
    >
      <Letterhead
        title="Purchase order"
        from={
          <div className="text-muted-foreground text-[11px] leading-tight">
            <AddressBlock address={from} />
            {company?.email && <div>{company.email}</div>}
          </div>
        }
      >
        <FactList
          className="text-[12px]"
          facts={[
            ["PO no.", <span className="font-mono">{order.poNo}</span>],
            ["Date", formatDate(order.orderDate)],
            ["Account", order.supplierCode],
            ["Currency", order.currencyCode],
            ...(order.salesOrderNo !== null
              ? [["Our order", String(order.salesOrderNo)] as const]
              : []),
            ...(order.createdByName ? [["Buyer", order.createdByName] as const] : []),
          ]}
        />
      </Letterhead>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <SectionHeading>To</SectionHeading>
          <AddressBlock address={orderAddress(order, supplier, addresses)} />
          {supplier?.poEmail && <div className="text-muted-foreground">{supplier.poEmail}</div>}
        </div>
        <div>
          <SectionHeading>Deliver to</SectionHeading>
          {order.deliverTo === "customer" ? (
            <p>Our customer's address, as arranged with you{order.notes ? " (see notes)" : ""}.</p>
          ) : order.deliverTo === "blank" ? (
            <p>As arranged with you{order.notes ? " (see notes)" : ""}.</p>
          ) : (
            <AddressBlock address={from} />
          )}
        </div>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">#</th>
            <th className="py-1 pr-2 font-semibold">Item</th>
            <th className="py-1 pr-2 font-semibold">Due</th>
            <th className="py-1 pr-2 text-right font-semibold">Quantity</th>
            {showPrices && <th className="py-1 pr-2 text-right font-semibold">Price</th>}
            {showPrices && <th className="py-1 text-right font-semibold">Value</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id} className="border-foreground/20 border-b align-top break-inside-avoid">
              <td className="py-1.5 pr-2 font-mono">{l.lineNo}</td>
              <td className="py-1.5 pr-2">
                <div className="font-medium">
                  {[boardSize(l.partNo), l.description || l.partNo].filter(Boolean).join(" · ") ||
                    "—"}
                </div>
                <div className="text-muted-foreground text-[11px]">
                  {[
                    l.partNo && l.description ? l.partNo : null,
                    l.supplierRef && `Your ref. ${l.supplierRef}`,
                    l.sheetFt2 !== null && `${formatNumber(l.sheetFt2)} ft² a sheet`,
                    l.worksOrderNo !== null && `For job ${l.worksOrderNo}`,
                    l.packSize !== null && `Packs of ${formatNumber(l.packSize)}`,
                    l.discountPct > 0 && `${formatNumber(l.discountPct)}% discount`,
                    toolingLineText(l),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {l.boardCombination && (
                  <div className="text-[11px]" data-testid="po-line-combination">
                    <span className="font-semibold">Linerboard combination:</span>{" "}
                    {combinationText(l.boardCombination)}
                  </div>
                )}
              </td>
              <td className="py-1.5 pr-2 whitespace-nowrap">
                {l.dueOn ? formatDate(l.dueOn) : "—"}
              </td>
              <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {quantityText(l)}
              </td>
              {showPrices && (
                <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                  {formatAmount(l.price, order.currencyCode)} {priceBasisText(l)}
                </td>
              )}
              {showPrices && (
                <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                  {formatAmount(l.value, order.currencyCode)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        {showPrices && (
          <tfoot>
            <tr className="border-foreground border-t-2 font-semibold">
              <td colSpan={5} className="py-1.5 pr-2 text-right">
                Total ({order.currencyCode})
              </td>
              <td className="py-1.5 text-right tabular">
                {formatAmount(order.totalValue, order.currencyCode)}
              </td>
            </tr>
          </tfoot>
        )}
      </table>

      {order.notes && (
        <div>
          <SectionHeading>Notes</SectionHeading>
          <p className="whitespace-pre-line">{order.notes}</p>
        </div>
      )}

      {order.type === "tooling" && <EnclosedFiles poNo={order.poNo} />}

      <p className="text-muted-foreground border-foreground/30 border-t pt-2 text-[11px]">
        Please quote PO {order.poNo} on your delivery note and invoice
        {order.receiptTolerancePct > 0
          ? `. Deliveries more than ${formatNumber(order.receiptTolerancePct)}% over or under a line's quantity need our agreement first.`
          : "."}
      </p>
    </PrintSheet>
  );
}

/** The supplier and its order addresses; the document prints without them if they fail. */
export function SupplierDetails({
  supplierCode,
  children,
}: {
  readonly supplierCode: string;
  readonly children: (
    supplier: Supplier | null,
    addresses: ReadonlyArray<SupplierAddress>,
  ) => ReactNode;
}) {
  const supplier = useAtomValue(supplierAtom(supplierCode));
  const addresses = useAtomValue(supplierAddressesAtom(supplierCode));
  if (AsyncResult.isInitial(supplier) || AsyncResult.isInitial(addresses)) {
    return <DocumentSkeleton />;
  }
  return children(
    AsyncResult.getOrElse(supplier, () => null),
    AsyncResult.getOrElse(addresses, () => [] as ReadonlyArray<SupplierAddress>),
  );
}
