import type { OrderAcknowledgement, SalesOrderCharge } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  AddressBlock,
  type AddressLike,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { amount, date, linePrice as formatLinePrice, formatNumber, qty } from "@/lib/format";
import { palletLines } from "@/lib/pallet-charge";

/**
 * The order acknowledgement as the customer gets it (rl-erp round 22): bill-to and ship-to, their PO (or a request for it), our quote, the ship
 * date, the terms F.O.B. our plant, each line with its price and amount, the one-time charges
 * billed on the first invoice, the total with taxes extra, and the over/under tolerance.
 * Staff without `prices.view` get it with the prices and total blank.
 */

export const NO_PO_TEXT = "Please send your PO number";

const chargeNote = (c: SalesOrderCharge) =>
  c.recurring ? "Billed with each shipment" : "One-time, billed on the first invoice";

/**
 * The pallets of each line that charges for them: an estimate, since the final count is what
 * ships. With no quantity per pallet on the item only the price is known.
 */
const palletRows = (ack: OrderAcknowledgement) =>
  palletLines(ack.lines).map(({ line, estimate }) => ({
    lineNo: line.lineNo,
    title: `Pallets for line ${line.lineNo}${estimate.total === null ? "" : " (estimate)"}`,
    note:
      estimate.total === null
        ? "Charged per pallet. The final pallet count is billed on the invoice."
        : "Estimate: the final pallet count is billed on the invoice.",
    ...estimate,
  }));

/** What the total leaves out; null when nothing. */
const notInTotal = (recurring: boolean, pallets: boolean): string | null =>
  recurring && pallets
    ? "Charges billed with each shipment, and pallets, are not in the total."
    : recurring
      ? "Charges billed with each shipment are not in the total."
      : pallets
        ? "Pallets are not in the total."
        : null;

/** A line's price and amount. One made without invoicing is not billed, nor in the total. */
const linePrice = (l: OrderAcknowledgement["lines"][number]) =>
  l.orderType === "works_only"
    ? { price: "—", unit: "", amount: "Not billed" }
    : {
        price: formatLinePrice(l.price, l.priceUnitText === "each" ? 1 : 0),
        unit: l.priceUnitText,
        amount: amount(l.lineValue),
      };

const overUnderText = (ack: OrderAcknowledgement) =>
  `Quantities may run ${formatNumber(ack.overUnderPct)}% over or under and are invoiced as shipped.`;

const termsText = (ack: OrderAcknowledgement) =>
  [ack.paymentTerms.trim(), "F.O.B. our plant"].filter(Boolean).join(" · ");

/** An enclosed spec document as printed: its reference and the lines it is for. */
const enclosedText = (d: OrderAcknowledgement["documents"][number]) =>
  `${d.reference} (${d.lineNos.length === 1 ? "line" : "lines"} ${d.lineNos.join(", ")})`;

/** Sub-lines under a line's description: part, their ref, the quote, a PO or date of its own. */
const lineDetails = (ack: OrderAcknowledgement, line: OrderAcknowledgement["lines"][number]) =>
  [
    `Item ${line.partNo}`,
    line.customerRef && `Your ref ${line.customerRef}`,
    line.quoteDescription && line.quoteDescription !== line.description && line.quoteDescription,
    line.customerPo && `Your PO ${line.customerPo}`,
    line.dueOn !== ack.shipBy && `Ships ${date(line.dueOn)}`,
  ].filter((s): s is string => typeof s === "string" && s !== "");

export function AcknowledgementDocument({ ack }: { readonly ack: OrderAcknowledgement }) {
  const shipTo: AddressLike = ack.deliveryAddress ?? ack.invoiceAddress;
  const pallets = palletRows(ack);
  const leftOut = notInTotal(
    ack.charges.some((c) => c.recurring),
    pallets.length > 0,
  );
  return (
    <PrintSheet label={`Order acknowledgement ${ack.orderNo}`} className="space-y-5 text-[12px]">
      <Letterhead title="Order acknowledgement">
        <FactList
          className="ml-auto w-fit text-[12px]"
          facts={[
            [
              "Your PO",
              ack.customerPo ? (
                <span className="font-semibold">{ack.customerPo}</span>
              ) : (
                <span className="text-brand font-medium italic">{NO_PO_TEXT}</span>
              ),
            ],
            ["Our order", <span className="font-mono">{ack.orderNo}</span>],
            ["Order date", date(ack.orderDate)],
            ["Account", ack.customerCode],
            ...(ack.quoteNos.length > 0
              ? [
                  [
                    ack.quoteNos.length === 1 ? "Our quote" : "Our quotes",
                    ack.quoteNos.join(", "),
                  ] as const,
                ]
              : []),
          ]}
        />
      </Letterhead>

      {ack.status === "cancelled" && (
        <p className="border-foreground rounded-sm border-2 px-3 py-1.5 text-center text-[13px] font-semibold tracking-[0.04em] uppercase">
          Cancelled: this order will not be made or shipped.
        </p>
      )}

      <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 print:grid-cols-3">
        <div>
          <SectionHeading>Bill to</SectionHeading>
          <AddressBlock address={ack.invoiceAddress} />
        </div>
        <div>
          <SectionHeading>Ship to</SectionHeading>
          <AddressBlock address={shipTo} />
        </div>
        <div className="space-y-3">
          <div>
            <SectionHeading>Ship date</SectionHeading>
            <p className="font-semibold">{ack.shipBy ? date(ack.shipBy) : "To be confirmed"}</p>
          </div>
          <div>
            <SectionHeading>Terms</SectionHeading>
            <p>{termsText(ack)}</p>
          </div>
        </div>
      </div>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
            <th className="py-1 pr-2 font-semibold">Description</th>
            <th className="py-1 pr-2 text-right font-semibold">Qty</th>
            <th className="py-1 pr-2 text-right font-semibold">Unit price</th>
            <th className="py-1 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {ack.lines.map((l) => (
            <tr
              key={l.lineNo}
              className="border-foreground/20 border-b align-top break-inside-avoid"
            >
              <td className="py-1.5 pr-2">
                <div className="font-medium">{l.description || "—"}</div>
                {lineDetails(ack, l).map((d) => (
                  <div key={d} className="text-muted-foreground text-[11px]">
                    {d}
                  </div>
                ))}
              </td>
              <td className="py-1.5 pr-2 text-right tabular">{qty(l.quantity)}</td>
              <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {linePrice(l).price}
                <span className="text-muted-foreground ml-1 text-[10px]">{linePrice(l).unit}</span>
              </td>
              <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                {linePrice(l).amount}
              </td>
            </tr>
          ))}
          {ack.charges.map((c) => (
            <tr key={c.id} className="border-foreground/20 border-b align-top break-inside-avoid">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{c.description}</div>
                <div className="text-muted-foreground text-[11px]">{chargeNote(c)}</div>
              </td>
              <td className="py-1.5 pr-2 text-right tabular">1</td>
              <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {amount(c.value)}
              </td>
              <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                {amount(c.value)}
                {c.recurring && (
                  <span className="text-muted-foreground ml-1 text-[10px]">each shipment</span>
                )}
              </td>
            </tr>
          ))}
          {pallets.map((p) => (
            <tr
              key={`pallets-${p.lineNo}`}
              className="border-foreground/20 border-b align-top break-inside-avoid"
            >
              <td className="py-1.5 pr-2">
                <div className="font-medium">{p.title}</div>
                <div className="text-muted-foreground text-[11px]">{p.note}</div>
              </td>
              <td className="py-1.5 pr-2 text-right tabular">
                {p.pallets === null ? "—" : qty(p.pallets)}
              </td>
              <td className="py-1.5 pr-2 text-right whitespace-nowrap tabular">
                {amount(p.price)}
                <span className="text-muted-foreground ml-1 text-[10px]">a pallet</span>
              </td>
              <td className="py-1.5 text-right font-medium whitespace-nowrap tabular">
                {p.total === null ? "—" : amount(p.total)}
              </td>
            </tr>
          ))}
          {ack.lines.length === 0 && (
            <tr>
              <td colSpan={4} className="text-muted-foreground py-3">
                No lines on this order.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="flex items-start justify-between gap-8 break-inside-avoid">
        <div className="max-w-[55%] space-y-2">
          {ack.specialInstructions && (
            <div>
              <SectionHeading>Special instructions</SectionHeading>
              <p className="whitespace-pre-line">{ack.specialInstructions}</p>
            </div>
          )}
          {ack.documents.length > 0 && (
            <div>
              <SectionHeading>Enclosed</SectionHeading>
              <ul>
                {ack.documents.map((d) => (
                  <li key={`${d.reference}-${d.lineNos.join(",")}`}>{enclosedText(d)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <dl className="ml-auto w-72 space-y-1">
          <div className="border-foreground border-t-2 pt-1">
            <TotalRow
              label={<span className="font-semibold">Total {ack.currencyCode}</span>}
              value={<span className="text-[14px] font-bold">{amount(ack.total)}</span>}
            />
          </div>
          <TotalRow label="Taxes" value="extra as applicable" />
          {leftOut && <p className="text-muted-foreground text-[10px]">{leftOut}</p>}
        </dl>
      </div>

      <footer className="border-foreground/30 text-muted-foreground space-y-0.5 border-t pt-2 text-[11px]">
        <p>
          {overUnderText(ack)} Please check the details above and tell us within one business day if
          anything needs to change. Thank you for your order.
        </p>
        <p className="text-[10px]">RL Packaging · Order acknowledgement {ack.orderNo}</p>
      </footer>
    </PrintSheet>
  );
}

function TotalRow({ label, value }: { readonly label: ReactNode; readonly value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt>{label}</dt>
      <dd className="tabular">{value}</dd>
    </div>
  );
}

const pad = (s: string, n: number, right = false) =>
  right ? s.slice(0, n).padStart(n) : s.slice(0, n).padEnd(n);

/** The acknowledgement as plain text, to paste into an email. */
export function acknowledgementText(ack: OrderAcknowledgement): string {
  const shipTo = ack.deliveryAddress ?? ack.invoiceAddress;
  const place = [shipTo.city, shipTo.region].filter(Boolean).join(" ");
  const rule = "-".repeat(74);
  const pallets = palletRows(ack);
  const rows = [
    ...ack.lines.map(
      (l) =>
        pad(l.description || l.partNo, 38) +
        pad(qty(l.quantity), 10, true) +
        pad(`${linePrice(l).price} ${linePrice(l).unit}`.trim(), 14, true) +
        pad(linePrice(l).amount, 12, true),
    ),
    ...ack.charges.map(
      (c) =>
        pad(`${c.description} (${c.recurring ? "each shipment" : "one-time"})`, 38) +
        pad("1", 10, true) +
        pad(amount(c.value), 14, true) +
        pad(amount(c.value), 12, true),
    ),
    ...pallets.map(
      (p) =>
        pad(p.title, 38) +
        pad(p.pallets === null ? "" : qty(p.pallets), 10, true) +
        pad(`${amount(p.price)} a pallet`, 14, true) +
        pad(p.total === null ? "" : amount(p.total), 12, true),
    ),
  ];
  return [
    "RL Packaging",
    `ORDER ACKNOWLEDGEMENT ${ack.orderNo}`,
    `Order date: ${date(ack.orderDate)}`,
    `Your PO: ${ack.customerPo || `(${NO_PO_TEXT.toLowerCase()})`}` +
      (ack.quoteNos.length > 0 ? `   Our quote: ${ack.quoteNos.join(", ")}` : ""),
    `Ship date: ${ack.shipBy ? date(ack.shipBy) : "to be confirmed"}   Terms: ${termsText(ack)}`,
    "",
    "Ship to:",
    ...[shipTo.name, ...shipTo.lines, [place, shipTo.postcode].filter(Boolean).join("  ")]
      .filter(Boolean)
      .map((x) => `  ${x}`),
    "",
    pad("Description", 38) +
      pad("Qty", 10, true) +
      pad("Unit price", 14, true) +
      pad("Amount", 12, true),
    rule,
    ...rows,
    rule,
    pad(`TOTAL ${ack.currencyCode} (taxes extra)`, 62) + pad(amount(ack.total), 12, true),
    ...(pallets.length > 0
      ? ["Pallets are not in the total: the final pallet count is billed on the invoice."]
      : []),
    ...(ack.documents.length > 0
      ? ["", `Enclosed: ${ack.documents.map(enclosedText).join("; ")}`]
      : []),
    "",
    `${overUnderText(ack)} Please tell us within one business day if anything needs to change.`,
  ].join("\n");
}
