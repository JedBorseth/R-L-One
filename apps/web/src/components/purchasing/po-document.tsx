import { useAtomValue } from "@effect/atom-react";
import {
  boardMsf,
  type CompanySettings,
  combinationText,
  LB_PER_TON,
  type PrintedAddress,
  type PurchaseOrder,
  type PurchaseOrderLine,
  poLineItemCode,
  type Supplier,
  type SupplierAddress,
  supplierPoRef,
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
import { formatDate, formatNumber } from "@/lib/format";
import { describePartNo, parseBoardPartNo } from "@/lib/units";
import { supplierAddressesAtom, supplierAtom } from "@/rpc/suppliers";
import { millScoresText } from "./mill-scores";
import { formatAmount } from "./po-meta";
import { EnclosedFiles, toolingLineText } from "./tooling-po";

/**
 * The purchase order as the supplier gets it: who it is from and to, where to deliver (our
 * works, the customer's delivery address in full, or as arranged), and each line still wanted
 * with its quantity, due date and price. Cancelled lines are left off.
 * Prices print only for staff who can see costs (the server blanks them otherwise). A board
 * line prints its linerboard combination under the grade and sheet size. A board order prints
 * on one page (`onePage`, with `DOCKET_PAGE`), as OrderlineBOX's does.
 *
 * Board sheets print in inches only, width × length after the grade (Trello card 68): never
 * the part number, whose zero-padded sixteenths ("ECT 32 B-0768x1280") read as millimetres,
 * nor the square feet of a sheet. Each board line prints the MSF it orders, and the order
 * its total MSF.
 *
 * A board line for a job whose item has mill scores prints them in inches when the sheets are
 * ordered with them, and "No mill scores" when ordered plain (Trello card 86).
 *
 * A board line for a customer's item prints the PO number with the item's disguised code after
 * it (`70158-Z1014A`, Trello card 120), for the supplier to put on the load tag; the PO number
 * at the top and in the footer carries it too when every line has the same one. Nothing on the
 * supplier's copy names the customer, the customer's PO or the item number: the job and our
 * order number are RL's own. The one exception is board shipped straight to a customer, whose
 * delivery address names them.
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

/**
 * The customer's address a PO delivers to, as the supplier gets it: who and where, without
 * the customer's phone number or contact, which the owner has not asked to give suppliers.
 */
export const deliveryAddress = (address: PrintedAddress): AddressLike => ({
  name: address.name,
  lines: address.lines,
  city: address.city,
  region: address.region,
  postcode: address.postcode,
  country: address.country,
});

const priceBasisText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf"
    ? "/ MSF"
    : line.priceBasis === "per_ton"
      ? "/ ton"
      : `/ ${line.unitCode || "unit"}`;

/** A board sheet line's MSF ordered, else null. */
const lineMsf = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf" && line.sheetFt2 !== null
    ? boardMsf(line.quantity, line.sheetFt2)
    : null;

/**
 * What a line buys, and the detail under it. A board line leads with its grade and size in
 * inches; its description follows only when it says more than the size (imported board
 * descriptions are the old part number).
 */
const itemText = (line: PurchaseOrderLine) => {
  const board = parseBoardPartNo(line.partNo);
  if (board) {
    const description = line.description.trim();
    const extra =
      description && parseBoardPartNo(description) === null && description !== line.partNo
        ? description
        : null;
    return {
      title: [describePartNo(line.partNo ?? ""), extra].filter(Boolean).join(" · "),
      partNo: null,
    };
  }
  return {
    title: line.description || line.partNo || "—",
    partNo: line.partNo && line.description ? line.partNo : null,
  };
};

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
  const msfs = lines.map(lineMsf);
  const showMsf = msfs.some((m) => m !== null);
  const totalMsf = msfs.reduce<number>((sum, m) => sum + (m ?? 0), 0);
  const from = companyAddress(company);
  const codes = lines.map(poLineItemCode);
  // The PO number as the supplier quotes it: with the item code when the whole order has one.
  const [firstCode] = codes;
  const poRef = supplierPoRef(
    order.poNo,
    firstCode !== undefined && codes.every((c) => c === firstCode) ? firstCode : null,
  );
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
            [
              "PO no.",
              <span className="font-mono" data-testid="po-number">
                {poRef}
              </span>,
            ],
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
          {order.customerDeliveryAddress !== null ? (
            <div data-testid="po-deliver-to">
              <AddressBlock address={deliveryAddress(order.customerDeliveryAddress)} />
            </div>
          ) : order.deliverTo === "customer" ? (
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
            {showMsf && <th className="py-1 pr-2 text-right font-semibold">MSF</th>}
            {showPrices && <th className="py-1 pr-2 text-right font-semibold">Price</th>}
            {showPrices && <th className="py-1 text-right font-semibold">Value</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const item = itemText(l);
            const msf = msfs[i] ?? null;
            const code = codes[i] ?? null;
            return (
              <tr key={l.id} className="border-foreground/20 border-b align-top break-inside-avoid">
                <td className="py-1.5 pr-2 font-mono">{l.lineNo}</td>
                <td className="py-1.5 pr-2">
                  <div className="font-medium">{item.title}</div>
                  <div className="text-muted-foreground text-[11px]">
                    {[
                      item.partNo,
                      l.supplierRef && `Your ref. ${l.supplierRef}`,
                      l.worksOrderNo !== null && `For job ${l.worksOrderNo}`,
                      l.packSize !== null && `Packs of ${formatNumber(l.packSize)}`,
                      l.discountPct > 0 && `${formatNumber(l.discountPct)}% discount`,
                      toolingLineText(l),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {code !== null && (
                    <div className="text-[11px]" data-testid="po-line-ref">
                      <span className="font-semibold">PO no. for load tag:</span>{" "}
                      <span className="font-mono font-semibold">
                        {supplierPoRef(order.poNo, code)}
                      </span>
                    </div>
                  )}
                  {l.boardCombination && (
                    <div className="text-[11px]" data-testid="po-line-combination">
                      <span className="font-semibold">Linerboard combination:</span>{" "}
                      {combinationText(l.boardCombination)}
                    </div>
                  )}
                  {millScoresText(l) !== null && (
                    <div className="text-[11px] font-semibold" data-testid="po-line-mill-scores">
                      {millScoresText(l)}
                    </div>
                  )}
                </td>
                <td className="py-1.5 pr-2 whitespace-nowrap">
                  {l.dueOn ? formatDate(l.dueOn) : "—"}
                </td>
                <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                  {quantityText(l)}
                </td>
                {showMsf && (
                  <td
                    className="py-1.5 pr-2 text-right whitespace-nowrap tabular"
                    data-testid="po-line-msf"
                  >
                    {msf === null ? "—" : formatNumber(msf)}
                  </td>
                )}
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
            );
          })}
        </tbody>
        {(showMsf || showPrices) && (
          <tfoot>
            <tr className="border-foreground border-t-2 font-semibold">
              <td colSpan={4} className="py-1.5 pr-2 text-right">
                {showPrices ? `Total (${order.currencyCode})` : "Total"}
              </td>
              {showMsf && (
                <td
                  className="py-1.5 pr-2 text-right whitespace-nowrap tabular"
                  data-testid="po-total-msf"
                >
                  {formatNumber(totalMsf)} MSF
                </td>
              )}
              {showPrices && <td />}
              {showPrices && (
                <td className="py-1.5 text-right tabular">
                  {formatAmount(order.totalValue, order.currencyCode)}
                </td>
              )}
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
        Please quote PO {poRef} on your delivery note
        {order.type === "board" ? ", load tags" : ""} and invoice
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
