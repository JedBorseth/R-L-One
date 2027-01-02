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
  unitCount,
  unitPer,
} from "@rl-one/domain";
import { gradeLiner, HEX_FLUTE, parseStockGrade } from "@rl-one/domain/quoting";
import { drawingLabel } from "@/components/app/drawing-badge";
import { signOff } from "@/components/email/sign-off";
import type { AddressLike } from "@/components/print/print-page";
import { formatMoney, formatNumber, linePrice } from "@/lib/format";
import { describePartNo, parseBoardPartNo, sizeInches } from "@/lib/units";

/**
 * What a purchase order says to the supplier, word for word, for the PDF and the screens. Board
 * prints its grade and size in inches, never the part number, whose zero-padded sixteenths ("ECT 32
 * B-0768x1280") read as millimetres. Nothing on it names the customer, their PO or the item number,
 * except on an order shipped straight to them: their dock takes it in by those.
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
 * As entered, up to four decimals ("$61.255"): rounded to the cent, the supplier's total would not
 * come from the price they read. A price each has at least three, others at least two.
 */
export const formatUnitPrice = (value: number | null, currency = "CAD", each = false) =>
  value === null
    ? "—"
    : formatAmount(value, currency).replace(/[\d,]+\.\d+/, linePrice(value, each ? 1 : 0));

/** "12 cases", "500 pcs". */
export const unitQuantity = (quantity: number, unitCode: string) =>
  `${formatNumber(quantity)} ${unitCount(unitCode, quantity)}`.trim();

/** 124 187 235 276 */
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
 * Without the customer's phone number or contact, which the owner has not asked to give suppliers.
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

export const orderPoRef = (order: PurchaseOrder) => {
  const codes = linesToPrint(order).map(poLineItemCode);
  const [first] = codes;
  return supplierPoRef(
    order.poNo,
    first !== undefined && codes.every((c) => c === first) ? first : null,
  );
};

/** For a customer's item, `70158-Z1014A`: the code the supplier puts on the load tag. */
export const lineLoadTagRef = (order: PurchaseOrder, line: PurchaseOrderLine) => {
  const code = poLineItemCode(line);
  return code === null ? null : supplierPoRef(order.poNo, code);
};

export const priceBasisText = (line: PurchaseOrderLine) =>
  line.priceBasis === "per_msf"
    ? "/ MSF"
    : line.priceBasis === "per_ton"
      ? "/ ton"
      : line.unitCode === ""
        ? "/ unit"
        : unitPer(line.unitCode);

/** Kept at 0: not one whose price is hidden (null) from staff who can't see costs. */
export const isUnpriced = (line: PurchaseOrderLine) =>
  line.status !== "cancelled" && line.price === 0;

/**
 * "$61.255 / MSF". A line with no price says so: at "$0.00" the supplier may take it as the price
 * agreed.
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
 * A board line leads with its grade and size. Its part number or description follows only when it
 * says more: imported board descriptions are the old part number.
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
 * "Kraft liner", "White liner": the outside of a board line's sheets. Null for a grade that can't
 * be read or names no liner: better left out than told wrong to the mill.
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
