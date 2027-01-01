import type {
  AckChange,
  CompanySettings,
  OrderAcknowledgement,
  SalesOrderCharge,
} from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import { signOff } from "@/components/email/sign-off";
import {
  amount,
  date,
  linePrice as formatLinePrice,
  formatNumber,
  formatPlace,
  qty,
} from "@/lib/format";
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
 * The pallets of each line that charges for them, each listed straight under its line
 * (`palletsUnder`): an estimate, since the final count is what ships. With no quantity per pallet
 * on the item only the price is known.
 */
export const palletRows = (ack: OrderAcknowledgement) =>
  palletLines(isCancelled(ack) ? [] : ack.lines).map(({ line, estimate }) => ({
    lineNo: line.lineNo,
    title: estimate.total === null ? "Pallets" : "Pallets (estimate)",
    note:
      estimate.total === null
        ? "Charged per pallet. The final pallet count is billed on the invoice."
        : "Estimate: the final pallet count is billed on the invoice.",
    ...estimate,
  }));

/** Of `palletRows`, those to list under a line. */
export const palletsUnder = (
  pallets: ReturnType<typeof palletRows>,
  line: OrderAcknowledgement["lines"][number],
) => pallets.filter((p) => p.lineNo === line.lineNo);

/** What the total leaves out; null when nothing. */
export const notInTotal = (recurring: boolean, pallets: boolean): string | null =>
  recurring && pallets
    ? "Charges billed with each shipment, and pallets, are not in the total."
    : recurring
      ? "Charges billed with each shipment are not in the total."
      : pallets
        ? "Pallets are not in the total."
        : null;

/** On a cancelled order's, which confirms what was cancelled. */
export const CANCELLED_TEXT = "Cancelled: this order will not be made or shipped.";
export const isCancelled = (ack: OrderAcknowledgement) => ack.status === "cancelled";

/** Null for the first acknowledgement; "Revised", "Revised (2nd time)" for one that corrects it. */
export const revisedText = (ack: Pick<OrderAcknowledgement, "revision">): string | null =>
  ack.revision <= 0 ? null : ack.revision === 1 ? "Revised" : `Revised (revision ${ack.revision})`;

const CHANGE_WORDS: Record<Exclude<AckChange["field"], "line_added" | "line_removed">, string> = {
  item: "item",
  description: "description",
  quantity: "quantity",
  price: "price",
  due: "ship date",
  customer_po: "your PO",
  ship_to: "ship to",
  instructions: "special instructions",
  charge: "charge",
};

/** One change, as the customer reads it: "Line 1 quantity: 300, was 200". */
export const changeText = (c: AckChange): string => {
  const line = c.lineNo === null ? "" : `Line ${c.lineNo}`;
  if (c.field === "line_added") {
    return `${line} added: ${c.what}${typeof c.to === "number" ? `, ${qty(c.to)}` : ""}`;
  }
  if (c.field === "line_removed") return `${line} taken off: ${c.what}`;
  const said = (v: AckChange["from"]) =>
    v === null || v === ""
      ? "none"
      : c.field === "due"
        ? date(String(v))
        : typeof v !== "number"
          ? v
          : c.field === "quantity"
            ? qty(v)
            : c.field === "price"
              ? formatLinePrice(v, 1)
              : amount(v);
  const words = CHANGE_WORDS[c.field];
  const name = c.field === "charge" ? `Charge, ${c.what}` : line ? `${line} ${words}` : words;
  const subject = name.charAt(0).toUpperCase() + name.slice(1);
  // Long texts, and what this reader may not see, are only said to have changed.
  if (c.field === "instructions" || (c.from === null && c.to === null)) return `${subject} changed`;
  if (c.field === "charge" && c.from === null) return `${subject} added: ${said(c.to)}`;
  if (c.field === "charge" && c.to === null) return `${subject} taken off`;
  return `${subject}: ${said(c.to)}, was ${said(c.from)}`;
};

/** What a revised acknowledgement says changed; empty for a first one, or when it isn't known. */
export const changeTexts = (
  ack: Pick<OrderAcknowledgement, "changes" | "status">,
): ReadonlyArray<string> => (ack.status === "cancelled" ? [] : ack.changes.map(changeText));

/** The charges it prints: none once the order is cancelled. */
export const chargeRows = (ack: OrderAcknowledgement) => (isCancelled(ack) ? [] : ack.charges);

/**
 * A line's price and amount. One made without invoicing is not billed, nor in the total, and
 * neither is a cancelled one.
 */
export const linePrice = (ack: OrderAcknowledgement, l: OrderAcknowledgement["lines"][number]) =>
  l.orderType === "works_only"
    ? { price: "—", unit: "", amount: "Not billed" }
    : {
        price: formatLinePrice(l.price, l.priceUnitText === "each" ? 1 : 0),
        unit: l.priceUnitText,
        amount: isCancelled(ack) ? "Cancelled" : amount(l.lineValue),
      };

/** "Line 2", "Lines 2 and 3", "Lines 1, 2 and 4". */
const linesText = (nos: ReadonlyArray<number>) =>
  nos.length === 1
    ? `Line ${nos[0]}`
    : `Lines ${nos.slice(0, -1).join(", ")} and ${nos[nos.length - 1]}`;

/** What may ship against what was ordered: the tolerance, but not for an exact quantity. */
export const overUnderText = (ack: OrderAcknowledgement) => {
  const tolerance = `${formatNumber(ack.overUnderPct)}% over or under and are invoiced as shipped`;
  const exact = ack.lines.filter((l) => l.exactQty);
  if (exact.length === 0) return `Quantities may run ${tolerance}.`;
  const noMore = "for the exact quantity: we ship no more than ordered";
  return exact.length === ack.lines.length
    ? `This order is ${noMore}.`
    : `${linesText(exact.map((l) => l.lineNo))} ${exact.length === 1 ? "is" : "are"} ${noMore}. Other quantities may run ${tolerance}.`;
};

/** The closing sentences: the tolerance, and what to do when something is wrong. */
export const closingText = (ack: OrderAcknowledgement) =>
  isCancelled(ack)
    ? `This confirms that order ${ack.orderNo} is cancelled. Please tell us within one business day if that is not right.`
    : `${overUnderText(ack)} Please check the details above and tell us within one business day if anything needs to change. Thank you for your order.`;

export const termsText = (ack: OrderAcknowledgement) =>
  [ack.paymentTerms.trim(), "F.O.B. our plant"].filter(Boolean).join(" · ");

/** The order's ship date, its earliest line's. */
export const shipDateText = (ack: OrderAcknowledgement) =>
  isCancelled(ack) ? "Not shipping" : ack.shipBy ? date(ack.shipBy) : "To be confirmed";

/** An enclosed spec document as printed: its reference and the lines it is for. */
export const enclosedText = (d: OrderAcknowledgement["documents"][number]) =>
  `${d.reference} (${d.lineNos.length === 1 ? "line" : "lines"} ${d.lineNos.join(", ")})`;

/** One delivery of a line's call-off schedule: "Delivery 2: 500 on Mar 4, 2027 (release 88)". */
const callOffText = (c: OrderAcknowledgement["lines"][number]["callOffs"][number]) =>
  `Delivery ${c.seq}: ${qty(c.quantity)} on ${date(c.dueOn)}${c.reference ? ` (your ref ${c.reference})` : ""}`;

/** What a line in deliveries leaves to be called off; null when they cover it. */
const toCallOffText = (line: OrderAcknowledgement["lines"][number]) => {
  const left = line.quantity - line.callOffs.reduce((sum, c) => sum + c.quantity, 0);
  return line.callOffs.length > 0 && left > 0 && `${qty(left)} still to be called off`;
};

/** Where a line goes when not where the order goes: "Ships to ZZ Depot, 1 Dock Rd, Kelowna BC". */
const shipToText = (a: NonNullable<OrderAcknowledgement["lines"][number]["shipTo"]>) =>
  `Ships to ${[a.name, ...a.lines, ...formatPlace(a)].filter(Boolean).join(", ")}`;

/**
 * Sub-lines under a line's description: part, their ref, the quote, a PO, delivery reference,
 * ship-to or date of its own, an exact quantity, disposable pallets, and its delivery schedule
 * when it is called off.
 */
export const lineDetails = (
  ack: OrderAcknowledgement,
  line: OrderAcknowledgement["lines"][number],
) =>
  [
    line.rush && "Rush",
    `Item ${line.partNo}`,
    line.customerRef && `Your ref ${line.customerRef}`,
    line.quoteDescription && line.quoteDescription !== line.description && line.quoteDescription,
    line.customerPo && `Your PO ${line.customerPo}`,
    line.deliveryRef && `Your delivery ref ${line.deliveryRef}`,
    line.shipTo && shipToText(line.shipTo),
    line.exactQty && `${LINE_INSTRUCTION_LABELS.exactQty}: no more than ordered`,
    line.disposablePallets && LINE_INSTRUCTION_LABELS.disposablePallets,
    // A schedule gives the dates itself.
    !isCancelled(ack) &&
      line.callOffs.length === 0 &&
      line.dueOn !== ack.shipBy &&
      `Ships ${date(line.dueOn)}`,
    ...(isCancelled(ack) ? [] : [...line.callOffs.map(callOffText), toCallOffText(line)]),
  ].filter((s): s is string => typeof s === "string" && s !== "");

/** The widths of the text's table: what it is, then the quantity, unit price and amount. */
const TITLE = 32;
const FIGURES = [10, 20, 12] as const;
const WIDTH = TITLE + FIGURES[0] + FIGURES[1] + FIGURES[2];

/**
 * A figure at the right of its column, never cut and never against the one before it: email shows
 * the text in any font, where "8" and "13.11 a pallet" side by side read as 813.11.
 */
const figure = (s: string, n: number) => (s === "" ? "" : `  ${s}`).padStart(n);

/** A row's title and its figures, lined up under the headings. */
const columns = (title: string, quantity: string, price: string, value: string) =>
  (
    title.padEnd(TITLE) +
    figure(quantity, FIGURES[0]) +
    figure(price, FIGURES[1]) +
    figure(value, FIGURES[2])
  ).trimEnd();

/** `s` broken between words into lines of `n` characters or fewer; a longer word stands alone. */
const wrap = (s: string, n: number): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && `${last} ${word}`.length <= n)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.length === 0 ? [""] : lines;
};

/** A row of the text's table; what doesn't fit beside the figures goes on lines of its own. */
const textRow = (title: string, quantity: string, price: string, value: string) => {
  const [first = "", ...rest] = wrap(title, TITLE);
  // A word too long for the column would push the figures along, so it gets a line to itself.
  const lead = first.length > TITLE ? [first] : [];
  return [...lead, columns(lead.length > 0 ? "" : first, quantity, price, value), ...rest];
};

/** The acknowledgement as plain text, to paste into an email: all that the PDF says. */
export function acknowledgementText(ack: OrderAcknowledgement): string {
  const shipTo = ack.deliveryAddress ?? ack.invoiceAddress;
  const rule = "-".repeat(WIDTH);
  const pallets = palletRows(ack);
  const rows = [
    ...ack.lines.flatMap((l) => {
      const p = linePrice(ack, l);
      return [
        ...textRow(
          `${l.lineNo}. ${l.description || l.partNo}`,
          qty(l.quantity),
          l.price === null ? p.price : `${p.price} ${p.unit}`.trim(),
          p.amount,
        ),
        ...lineDetails(ack, l).map((detail) => `  ${detail}`),
        ...palletsUnder(pallets, l).flatMap((row) =>
          textRow(
            row.title,
            row.pallets === null ? "" : qty(row.pallets),
            `${amount(row.price)} a pallet`,
            row.total === null ? "" : amount(row.total),
          ),
        ),
      ];
    }),
    ...chargeRows(ack).flatMap((c) =>
      textRow(
        `${c.description} (${c.recurring ? "each shipment" : "one-time"})`,
        "1",
        amount(c.value),
        amount(c.value),
      ),
    ),
  ];
  return [
    "RL Packaging",
    `ORDER ACKNOWLEDGEMENT ${ack.orderNo}${ack.revision > 0 ? ` - ${revisedText(ack)?.toUpperCase()}` : ""}`,
    ...(ack.revision > 0 && !isCancelled(ack)
      ? ["This replaces the one we sent you before.", ...changeTexts(ack).map((c) => `  ${c}`)]
      : []),
    ...(isCancelled(ack) ? [CANCELLED_TEXT] : []),
    `Order date: ${date(ack.orderDate)}`,
    `Your PO: ${ack.customerPo || "(please send your PO number)"}` +
      (ack.quoteNos.length > 0 ? `   Our quote: ${ack.quoteNos.join(", ")}` : ""),
    ...(ack.orderedBy ? [`Ordered by: ${ack.orderedBy}`] : []),
    `Ship date: ${shipDateText(ack).toLowerCase()}   Terms: ${termsText(ack)}`,
    "",
    "Ship to:",
    ...[shipTo.name, ...shipTo.lines, ...formatPlace(shipTo)].filter(Boolean).map((x) => `  ${x}`),
    "",
    columns("Description", "Qty", "Unit price", "Amount"),
    rule,
    ...rows,
    rule,
    columns(
      `TOTAL ${ack.currencyCode}${isCancelled(ack) ? "" : " (taxes extra)"}`,
      "",
      "",
      amount(ack.total),
    ),
    ...(pallets.length > 0
      ? ["Pallets are not in the total: the final pallet count is billed on the invoice."]
      : []),
    ...(chargeRows(ack).some((c) => c.recurring) ? [notInTotal(true, false)] : []),
    ...(ack.documents.length > 0
      ? ["", `Enclosed: ${ack.documents.map(enclosedText).join("; ")}`]
      : []),
    ...(ack.specialInstructions
      ? ["", "Special instructions:", ...ack.specialInstructions.split("\n").map((x) => `  ${x}`)]
      : []),
    "",
    closingText(ack),
  ].join("\n");
}

/** What an email of several says: each order, its PO and when it ships, or that it is cancelled. */
export const acknowledgementsEmailText = (
  acks: ReadonlyArray<OrderAcknowledgement>,
  senderName: string,
  company: CompanySettings | null,
): string =>
  [
    "Hello,",
    "",
    `Attached are the acknowledgements of ${acks.length} orders, in one PDF:`,
    ...acks.map((a) =>
      [
        `- Order ${a.orderNo}`,
        a.customerPo.trim() === "" ? "please send your PO number" : `your PO ${a.customerPo}`,
        isCancelled(a) ? "cancelled" : `ship date ${shipDateText(a).toLowerCase()}`,
      ].join(", "),
    ),
    "",
    "Please check the details and tell us within one business day if anything needs to change.",
    "",
    signOff(senderName, company),
  ].join("\n");
