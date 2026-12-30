import type { OrderAcknowledgement, SalesOrderCharge } from "@rl-one/domain";
import { amount, date, linePrice as formatLinePrice, formatNumber, qty } from "@/lib/format";
import { palletLines } from "@/lib/pallet-charge";

/**
 * What the order acknowledgement says, word for word (rl-erp round 22): for the PDF the
 * customer gets (components/orders/pdf/) and the plain text staff paste into an email. No
 * React here: the PDF loads it in the browser and in Node alike.
 */

export const NO_PO_TEXT = "Please send your PO number";

export const chargeNote = (c: SalesOrderCharge) =>
  c.recurring ? "Billed with each shipment" : "One-time, billed on the first invoice";

/**
 * The pallets of each line that charges for them: an estimate, since the final count is what
 * ships. With no quantity per pallet on the item only the price is known.
 */
export const palletRows = (ack: OrderAcknowledgement) =>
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
export const notInTotal = (recurring: boolean, pallets: boolean): string | null =>
  recurring && pallets
    ? "Charges billed with each shipment, and pallets, are not in the total."
    : recurring
      ? "Charges billed with each shipment are not in the total."
      : pallets
        ? "Pallets are not in the total."
        : null;

/** A line's price and amount. One made without invoicing is not billed, nor in the total. */
export const linePrice = (l: OrderAcknowledgement["lines"][number]) =>
  l.orderType === "works_only"
    ? { price: "—", unit: "", amount: "Not billed" }
    : {
        price: formatLinePrice(l.price, l.priceUnitText === "each" ? 1 : 0),
        unit: l.priceUnitText,
        amount: amount(l.lineValue),
      };

export const overUnderText = (ack: OrderAcknowledgement) =>
  `Quantities may run ${formatNumber(ack.overUnderPct)}% over or under and are invoiced as shipped.`;

export const termsText = (ack: OrderAcknowledgement) =>
  [ack.paymentTerms.trim(), "F.O.B. our plant"].filter(Boolean).join(" · ");

/** An enclosed spec document as printed: its reference and the lines it is for. */
export const enclosedText = (d: OrderAcknowledgement["documents"][number]) =>
  `${d.reference} (${d.lineNos.length === 1 ? "line" : "lines"} ${d.lineNos.join(", ")})`;

/** One delivery of a line's call-off schedule: "Delivery 2: 500 on Mar 4, 2027 (release 88)". */
const callOffText = (c: OrderAcknowledgement["lines"][number]["callOffs"][number]) =>
  `Delivery ${c.seq}: ${qty(c.quantity)} on ${date(c.dueOn)}${c.reference ? ` (your ref ${c.reference})` : ""}`;

/** Where a line goes when not where the order goes: "Ships to ZZ Depot, 1 Dock Rd, Kelowna BC". */
const shipToText = (a: NonNullable<OrderAcknowledgement["lines"][number]["shipTo"]>) =>
  `Ships to ${[a.name, ...a.lines, [a.city, a.region, a.postcode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ")}`;

/**
 * Sub-lines under a line's description: part, their ref, the quote, a PO, delivery reference,
 * ship-to or date of its own, and its delivery schedule when it is called off.
 */
export const lineDetails = (
  ack: OrderAcknowledgement,
  line: OrderAcknowledgement["lines"][number],
) =>
  [
    `Item ${line.partNo}`,
    line.customerRef && `Your ref ${line.customerRef}`,
    line.quoteDescription && line.quoteDescription !== line.description && line.quoteDescription,
    line.customerPo && `Your PO ${line.customerPo}`,
    line.deliveryRef && `Your delivery ref ${line.deliveryRef}`,
    line.shipTo && shipToText(line.shipTo),
    // A schedule gives the dates itself.
    line.callOffs.length === 0 && line.dueOn !== ack.shipBy && `Ships ${date(line.dueOn)}`,
    ...line.callOffs.map(callOffText),
  ].filter((s): s is string => typeof s === "string" && s !== "");

const pad = (s: string, n: number, right = false) =>
  right ? s.slice(0, n).padStart(n) : s.slice(0, n).padEnd(n);

/** The acknowledgement as plain text, to paste into an email. */
export function acknowledgementText(ack: OrderAcknowledgement): string {
  const shipTo = ack.deliveryAddress ?? ack.invoiceAddress;
  const place = [shipTo.city, shipTo.region].filter(Boolean).join(" ");
  const rule = "-".repeat(74);
  const pallets = palletRows(ack);
  const rows = [
    ...ack.lines.flatMap((l) => [
      pad(l.description || l.partNo, 38) +
        pad(qty(l.quantity), 10, true) +
        pad(`${linePrice(l).price} ${linePrice(l).unit}`.trim(), 14, true) +
        pad(linePrice(l).amount, 12, true),
      ...(l.deliveryRef ? [`  Your delivery ref ${l.deliveryRef}`] : []),
      ...(l.shipTo ? [`  ${shipToText(l.shipTo)}`] : []),
      ...l.callOffs.map((c) => `  ${callOffText(c)}`),
    ]),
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
    ...(ack.orderedBy ? [`Ordered by: ${ack.orderedBy}`] : []),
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
