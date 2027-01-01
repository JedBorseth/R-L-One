import {
  type Attachment,
  boardMsf,
  type CompanySettings,
  LB_PER_TON,
  type PrintedAddress,
  type PurchaseOrder,
  type PurchaseOrderLine,
  poLineItemCode,
  type Supplier,
  type SupplierAddress,
  supplierPoRef,
} from "@rl-one/domain";
import { gradeLiner, HEX_FLUTE, parseStockGrade } from "@rl-one/domain/quoting";
import { drawingLabel } from "@/components/app/drawing-badge";
import { signOff } from "@/components/email/sign-off";
import type { AddressLike } from "@/components/print/print-page";
import { formatMoney, formatNumber, linePrice } from "@/lib/format";
import { describePartNo, parseBoardPartNo, sizeInches } from "@/lib/units";

/**
 * What a purchase order says to the supplier, word for word: the addresses, each line's item,
 * quantity and price, and the PO number as the supplier quotes it. React-free, so the PO's PDF
 * (components/purchasing/pdf/) and the screens share it.
 *
 * Board sheets print in inches only, width × length after the grade (Trello card 68): never
 * the part number, whose zero-padded sixteenths ("ECT 32 B-0768x1280") read as millimetres,
 * nor the square feet of a sheet. Each board line prints the MSF it orders, and the order
 * its total MSF.
 *
 * A board line for a customer's item prints the PO number with the item's disguised code after
 * it (`70158-Z1014A`, Trello card 120), for the supplier to put on the load tag; the PO number
 * at the top and in the footer carries it too when every line has the same one. Nothing on the
 * supplier's copy names the customer, the customer's PO or the item number: the job and our
 * order number are RL's own. The one exception is an order shipped straight to a customer: its
 * delivery address names them, and their PO prints under it for their dock to take it in by.
 */

/** An amount in the order's currency: "$1,234.50" in Canadian dollars, "USD 1,234.50" else. */
export const formatAmount = (value: number | null, currency = "CAD") => {
  if (value === null) return "—";
  if (currency === "CAD") return formatMoney(value);
  try {
    return new Intl.NumberFormat("en-CA", {
      style: "currency",
      currency,
      currencyDisplay: "code",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${formatMoney(value)} ${currency}`;
  }
};

/**
 * A unit price as it was entered, up to four decimals ("$61.255"): rounded to the cent, the
 * supplier's total would not come from the price they read. A price each has at least three
 * ("$1.050"), as on our other documents; one per MSF, 100 or 1,000 at least two.
 */
export const formatUnitPrice = (value: number | null, currency = "CAD", each = false) =>
  value === null
    ? "—"
    : formatAmount(value, currency).replace(/[\d,]+\.\d+/, linePrice(value, each ? 1 : 0));

/** How a unit reads to a supplier: one, several, and what a price is for. */
const UNIT_WORDS: Readonly<
  Record<string, { readonly one: string; readonly many: string; readonly per: string }>
> = {
  EAC: { one: "pc", many: "pcs", per: "each" },
  EA: { one: "pc", many: "pcs", per: "each" },
  HUN: { one: "pc", many: "pcs", per: "per 100" },
  THO: { one: "pc", many: "pcs", per: "per 1,000" },
  TH: { one: "pc", many: "pcs", per: "per 1,000" },
  LOT: { one: "pc", many: "pcs", per: "the lot" },
  CAS: { one: "case", many: "cases", per: "per case" },
  ROL: { one: "roll", many: "rolls", per: "per roll" },
  PAL: { one: "pallet", many: "pallets", per: "per pallet" },
  LB: { one: "lb", many: "lb", per: "per lb" },
  LBS: { one: "lb", many: "lb", per: "per lb" },
  KG: { one: "kg", many: "kg", per: "per kg" },
  KGS: { one: "kg", many: "kg", per: "per kg" },
  TON: { one: "ton", many: "tons", per: "per ton" },
  TNE: { one: "tonne", many: "tonnes", per: "per tonne" },
  TTH: { one: "pc", many: "pcs", per: "per 10,000" },
  HTH: { one: "pc", many: "pcs", per: "per 100,000" },
  FT2: { one: "sq ft", many: "sq ft", per: "per sq ft" },
  MSF: { one: "MSF", many: "MSF", per: "per MSF" },
  M2: { one: "sq m", many: "sq m", per: "per sq m" },
  SM: { one: "sq m", many: "sq m", per: "per sq m" },
  SQM: { one: "sq m", many: "sq m", per: "per sq m" },
  MTR: { one: "metre", many: "metres", per: "per metre" },
  LTR: { one: "litre", many: "litres", per: "per litre" },
};

/** "12 cases", "500 pcs"; a unit with no words of its own prints its code. */
export const unitQuantity = (quantity: number, unitCode: string) => {
  const words = UNIT_WORDS[unitCode];
  return `${formatNumber(quantity)} ${words ? (quantity === 1 ? words.one : words.many) : unitCode}`.trim();
};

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

/** The lines the supplier is asked for: every line but the cancelled ones. */
export const linesToPrint = (order: PurchaseOrder) =>
  order.lines.filter((l) => l.status !== "cancelled");

/** The PO number as the supplier quotes it: with the item code when every line has the same. */
export const orderPoRef = (order: PurchaseOrder) => {
  const codes = linesToPrint(order).map(poLineItemCode);
  const [first] = codes;
  return supplierPoRef(
    order.poNo,
    first !== undefined && codes.every((c) => c === first) ? first : null,
  );
};

/** A line's PO number for the load tag (`70158-Z1014A`), when it is for a customer's item. */
export const lineLoadTagRef = (order: PurchaseOrder, line: PurchaseOrderLine) => {
  const code = poLineItemCode(line);
  return code === null ? null : supplierPoRef(order.poNo, code);
};

export const priceBasisText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf"
    ? "/ MSF"
    : line.priceBasis === "per_ton"
      ? "/ ton"
      : (UNIT_WORDS[line.unitCode]?.per ?? `/ ${line.unitCode || "unit"}`);

/**
 * A line nobody has priced: it is kept at 0. Not one whose price is hidden (null) from staff who
 * can't see costs.
 */
export const isUnpriced = (line: PurchaseOrderLine) =>
  line.status !== "cancelled" && line.price === 0;

/**
 * A line's price as the supplier reads it, "$61.255 / MSF". A line with no price says so: at
 * "$0.00" the supplier may take it as the price agreed.
 */
export const linePriceText = (line: PurchaseOrderLine, currency: string) => {
  if (isUnpriced(line)) return "Price to be confirmed";
  const basis = priceBasisText(line);
  return `${formatUnitPrice(line.price, currency, basis === "each")} ${basis}`;
};

/** The order's total; an order with nothing priced yet has none to print. */
export const totalText = (order: PurchaseOrder) =>
  !order.totalValue && linesToPrint(order).some(isUnpriced)
    ? "To be confirmed"
    : formatAmount(order.totalValue, order.currencyCode);

/** Under the total: the lines it leaves out because they have no price; null when it has them all. */
export const unpricedText = (order: PurchaseOrder): string | null => {
  const nos = linesToPrint(order)
    .filter(isUnpriced)
    .map((l) => l.lineNo);
  if (nos.length === 0) return null;
  return nos.length === 1
    ? `The total excludes line ${nos[0]}, whose price is to be confirmed.`
    : `The total excludes lines ${nos.join(", ")}, whose prices are to be confirmed.`;
};

/** A board sheet line's MSF ordered, else null. */
export const lineMsf = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf" && line.sheetFt2 !== null
    ? boardMsf(line.quantity, line.sheetFt2)
    : null;

/**
 * What a line buys, and its part number when that says more. A board line leads with its grade
 * and size in inches; its description follows only when it says more than the size (imported
 * board descriptions are the old part number).
 */
export const itemText = (line: PurchaseOrderLine) => {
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

const LINERS = { kraft: "Kraft liner", white: "White liner", coated: "Coated liner" } as const;

/**
 * "Kraft liner", "White liner": the outside of the sheets a board line orders, which its grade
 * says only when it isn't kraft ("ECT 32 C"). Null for a line that is not board, and for a grade
 * that can't be read and names no liner: better left out than told wrong to the mill.
 */
export const linerText = (line: PurchaseOrderLine): string | null => {
  const board = parseBoardPartNo(line.partNo);
  if (board === null) return null;
  const grade = board.grade.replace(/^TRIM\s+/i, "");
  const named = gradeLiner(grade);
  if (named !== "kraft") return LINERS[named];
  const read = parseStockGrade(grade);
  // Hex board is priced by its thickness and has no liner colour to choose.
  return read !== null && read.flute !== HEX_FLUTE ? LINERS.kraft : null;
};

/** A line's quantity as ordered: sheets, pounds (and tons) for rolls, else units. */
export const quantityText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_ton"
    ? `${formatNumber(line.quantity)} lb (${formatNumber(line.quantity / LB_PER_TON)} t)`
    : line.priceBasis === "per_msf"
      ? `${formatNumber(line.quantity)} sheets`
      : unitQuantity(line.quantity, line.unitCode);

/** What the maker needs to know: number up, die or print size, press sheet, board. */
export const makerFacts = (line: PurchaseOrderLine): ReadonlyArray<string> => {
  const t = line.tooling;
  if (!t) return [];
  const size = sizeInches([t.width16ths, t.length16ths]);
  const sheet = sizeInches([t.sheetWidth16ths, t.sheetLength16ths]);
  return [
    t.kind === "die" && t.numberUp > 0 ? `${t.numberUp} up` : null,
    size ? `${t.kind === "die" ? "Die size" : "Print size"} ${size}` : null,
    t.kind === "die" && sheet ? `Press sheet ${sheet}` : null,
    // A line made while the flute was added to a grade that names it already has it twice.
    t.kind === "die" && t.board ? `Board ${t.board.replace(/ (\S+) \1$/, " $1")}` : null,
  ].filter((f): f is string => f !== null);
};

/** A tooling line on the printed order: the tool, its type, colours, items, size and drawing. */
export const toolingLineText = (line: PurchaseOrderLine): string | null => {
  const t = line.tooling;
  if (!t) return null;
  return [
    t.number
      ? `${t.kind === "die" ? "Die" : "Plate"} no. ${t.number}`
      : `New ${t.kind === "die" ? "die" : "plates"}: number to be confirmed`,
    t.dieTypeName ?? t.dieType,
    t.colours.length > 0 ? `Colours: ${t.colours.join(", ")}` : null,
    t.specNos.length > 0 ? `For our items ${t.specNos.join(", ")}` : null,
    ...makerFacts(line),
    t.drawing ? `Made to ${drawingLabel(t.drawing)} (${t.drawing.fileName})` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

/** The small print under a line's item: liner, part number, refs, job, packs, discount, tooling. */
export const lineDetailText = (line: PurchaseOrderLine) =>
  [
    linerText(line),
    itemText(line).partNo,
    line.supplierRef && `Your ref. ${line.supplierRef}`,
    line.worksOrderNo !== null && `For job ${line.worksOrderNo}`,
    line.packSize !== null && `Packs of ${formatNumber(line.packSize)}`,
    line.discountPct > 0 && `${formatNumber(line.discountPct)}% discount`,
    toolingLineText(line),
  ]
    .filter(Boolean)
    .join(" · ");

/** The files that go to the maker with a tooling PO: all but old revisions of a drawing. */
export const filesToSend = (files: ReadonlyArray<Attachment>) =>
  files.filter((f) => f.drawingStatus !== "old");

/** A file sent with a tooling PO as the order lists it: name, drawing and revision, note. */
export const enclosedFileText = (file: Attachment) =>
  `${file.fileName}${drawingLabel(file) ? ` · ${drawingLabel(file)}` : ""}${
    file.note ? ` (${file.note})` : ""
  }`;

/** Under the total: the order's prices never carry tax, which the supplier's invoice adds. */
export const TAX_TEXT = "Prices are before tax. Add any tax that applies on your invoice.";

/** The closing line: what to quote the PO number on, and the over/under allowance. */
export const closingText = (order: PurchaseOrder) =>
  `Please quote PO ${orderPoRef(order)} on your delivery note${
    order.type === "board" ? ", load tags" : ""
  } and invoice${
    order.receiptTolerancePct > 0
      ? `. Deliveries more than ${formatNumber(order.receiptTolerancePct)}% over or under a line's quantity need our agreement first.`
      : "."
  }`;

/** "Deliver to" when it isn't an address: our customer's, or as arranged. */
export const deliverToText = (order: PurchaseOrder): string | null =>
  order.customerDeliveryAddress !== null
    ? null
    : order.deliverTo === "customer"
      ? `Our customer's address, as arranged with you${order.notes ? " (see notes)" : ""}.`
      : order.deliverTo === "blank"
        ? `As arranged with you${order.notes ? " (see notes)" : ""}.`
        : null;

/** What an email of POs says: their numbers as the supplier quotes them, and the files with them. */
export const posEmailText = (
  orders: ReadonlyArray<PurchaseOrder>,
  files: ReadonlyArray<Pick<Attachment, "fileName">>,
  senderName: string,
  company: CompanySettings | null,
): string => {
  const [only] = orders;
  return [
    "Hello,",
    "",
    ...(orders.length === 1 && only
      ? [`Attached is our purchase order ${orderPoRef(only)}.`]
      : [
          `Attached are our ${orders.length} purchase orders, in one PDF:`,
          ...orders.map((o) => `- ${orderPoRef(o)}`),
        ]),
    ...(files.length > 0 ? [`With it: ${files.map((f) => f.fileName).join(", ")}.`] : []),
    "",
    signOff(senderName, company),
  ].join("\n");
};
