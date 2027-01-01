import {
  type CompanySettings,
  emailedInvoicesName,
  type InvoiceDetail,
  type InvoiceLine,
  type InvoicePriceUnit,
  type InvoiceSummary,
  type InvoiceTax,
  roundMoney,
} from "@rl-one/domain";
import { palletBreakdown } from "@/components/despatch/bol-copy";
import { signOff } from "@/components/email/sign-off";
import { fileNameOf, namedInFile } from "@/lib/file-name";
import { amount, formatDate, formatInteger, formatNumber, formatRate } from "@/lib/format";

/**
 * What an invoice or credit note says, word for word, for the printed document
 * (components/invoices/pdf/) and the staff screens. No React here: the PDF loads it in the
 * browser and in Node alike.
 */

/** "Invoice" or "Credit note". */
export const documentTitle = (type: InvoiceDetail["type"]) =>
  type === "credit_note" ? "Credit note" : "Invoice";

/** The PDF's title: "Invoice 500123", or how many a batch holds. */
export const invoicesTitle = (invoices: ReadonlyArray<InvoiceDetail>) => {
  const [only] = invoices;
  return invoices.length === 1 && only
    ? `${documentTitle(only.type)} ${only.invoiceNo}`
    : `${invoices.length} invoices and credit notes`;
};

/**
 * What the PDF is saved as, and attached to an email as. One document is named the way the office
 * files them: the customer's PO, the items, the number and the date. Several are named by their
 * numbers, or by how many there are.
 */
export const invoicesFileName = (invoices: ReadonlyArray<InvoiceDetail>) => {
  const [only] = invoices;
  if (invoices.length !== 1 || !only) {
    return emailedInvoicesName(
      invoices.map((i) => ({ invoiceNo: i.invoiceNo, isCredit: i.type === "credit_note" })),
    );
  }
  return fileNameOf(
    only.customerPo || namedInFile(only.lines.map((l) => l.customerPo)),
    namedInFile(only.lines.map((l) => l.partNo ?? "")),
    invoicesTitle(invoices),
    only.invoiceDate,
  );
};

/** "per 1,000", "each", "lot": how a line's price reads. */
export const perText = (unit: InvoicePriceUnit | undefined) => {
  if (!unit) return "";
  if (unit.perValue === 0) return "lot";
  if (unit.perValue === 1) return "each";
  return `per ${formatInteger(unit.perValue)}`;
};

/**
 * What a reprint is marked, so it is not taken for a second original: one amended after it was
 * issued says so, copy or not, since it replaces what the customer has.
 */
export const reprintMark = (inv: Pick<InvoiceDetail, "amendedOn">, copy: boolean) =>
  inv.amendedOn !== null ? (copy ? "Amended copy" : "Amended") : copy ? "Copy" : null;

/** The banner over a void or draft document; null over one that is issued. */
export const statusBanner = (inv: InvoiceDetail) => {
  if (inv.status === "void") return "Void: this document was cancelled and is not payable.";
  if (inv.status === "pending")
    return `Draft: this ${documentTitle(inv.type).toLowerCase()} has not been issued yet.`;
  return null;
};

/**
 * What the invoice says about the shipment and its references (SOPe002): despatch date,
 * carrier, note number, weights, volume, pallets (with what each weighs, on an invoice for goods
 * going to the United States) and a credit note's own reference. Only
 * the facts it has.
 */
export const shipmentFacts = (inv: InvoiceDetail): ReadonlyArray<readonly [string, string]> => {
  const facts: Array<readonly [string, string]> = [];
  if (inv.despatchedOn) facts.push(["Shipped on", formatDate(inv.despatchedOn)]);
  if (inv.haulier) facts.push(["Carrier", inv.haulier]);
  if (inv.noteNo) facts.push(["Note no.", inv.noteNo]);
  if (inv.creditRef) facts.push(["Credit ref.", inv.creditRef]);
  if (inv.grossWeight !== null) facts.push(["Gross weight", `${formatNumber(inv.grossWeight)} lb`]);
  if (inv.netWeight !== null) facts.push(["Net weight", `${formatNumber(inv.netWeight)} lb`]);
  if (inv.volume !== null) facts.push(["Volume", `${formatNumber(inv.volume)} ft³`]);
  if (inv.stillages !== null) facts.push(["Pallets", formatInteger(inv.stillages)]);
  if (inv.weightPerPallet !== null) {
    facts.push([
      "Weight per pallet",
      `${formatNumber(inv.weightPerPallet)} lb${inv.stillages === 1 ? "" : " average"}`,
    ]);
  }
  return facts;
};

/**
 * What the whole invoice says of where its goods were made and by whom, when every line of goods
 * says the same ("Product of Canada", "Manufactured by …"); else empty, and each line says its
 * own (`lineRefText`).
 */
export const invoiceOriginMarks = (inv: InvoiceDetail): ReadonlyArray<string> => {
  const goods = inv.lines.filter((l) => !l.isCharge && l.partId !== null);
  const [first] = goods;
  const said = (l: InvoiceLine) => JSON.stringify(l.originMarks);
  return first !== undefined && goods.every((l) => said(l) === said(first))
    ? first.originMarks
    : [];
};

/** A tax credit's taxes and amounts: "PST 7.00". */
const taxPartsText = (line: InvoiceLine) =>
  line.taxParts
    .map((part) => (part.taxValue === null ? part.name : `${part.name} ${amount(part.taxValue)}`))
    .join(", ");

/** "+10% plussage · 5% discount", "Price credit", "Tax only: PST 7.00", or null for a plain line. */
export const lineAdjustments = (line: InvoiceLine): string | null => {
  const parts = [
    line.taxCredit ? `Tax only: ${taxPartsText(line)}` : line.priceCredit ? "Price credit" : null,
    line.plussagePct > 0 ? `+${formatNumber(line.plussagePct)}% plussage` : null,
    line.discountPct > 0 ? `${formatNumber(line.discountPct)}% discount` : null,
  ].filter((p): p is string => p !== null);
  return parts.length === 0 ? null : parts.join(" · ");
};

/**
 * How one line of an invoice's tax summary reads: "GST 5%", "PST 7%", "No tax". A code that is
 * not split prints its description, which often names the rate already ("HST 13%").
 */
export const invoiceTaxLabel = (tax: Pick<InvoiceTax, "name" | "ratePct">): string =>
  tax.name === "No tax" || tax.name.includes("%")
    ? tax.name
    : `${tax.name} ${formatRate(tax.ratePct)}%`;

/**
 * An invoice's taxes as it prints them: GST charged under two tax codes (goods at GST, a die at GST
 * and PST) is one line, on everything it was charged on, as it is worked out.
 */
export const printedTaxes = (
  taxes: ReadonlyArray<InvoiceTax>,
): ReadonlyArray<InvoiceTax & { readonly taxCodes: ReadonlyArray<string> }> => {
  const byTax = new Map<string, InvoiceTax & { readonly taxCodes: ReadonlyArray<string> }>();
  const add = (a: number | null, b: number | null) =>
    a === null || b === null ? null : roundMoney(a + b);
  for (const tax of taxes) {
    const key = `${tax.name}@${tax.ratePct}@${tax.registrationNo}`;
    const codes = tax.taxCode === null ? [] : [tax.taxCode];
    const before = byTax.get(key);
    byTax.set(
      key,
      before === undefined
        ? { ...tax, taxCodes: codes }
        : {
            ...before,
            taxCodes: [...before.taxCodes, ...codes],
            goodsValue: add(before.goodsValue, tax.goodsValue),
            taxValue: add(before.taxValue, tax.taxValue),
          },
    );
  }
  return [...byTax.values()];
};

/** What a tax was charged on ("on 200.00"), or null where only tax was credited. */
export const taxedGoods = (tax: Pick<InvoiceTax, "goodsValue" | "taxValue">): number | null =>
  tax.goodsValue === 0 && tax.taxValue !== 0 ? null : tax.goodsValue;

/**
 * What a credit note credits, under its title: its invoice, the old system's invoice typed on
 * one on account, or the account. Null on an invoice.
 */
export const creditsText = (
  inv: Pick<InvoiceDetail, "type" | "creditedInvoiceNo" | "onAccount" | "oldInvoiceNo">,
): string | null => {
  if (inv.type !== "credit_note") return null;
  if (inv.creditedInvoiceNo !== null) return `Against invoice ${inv.creditedInvoiceNo}`;
  return inv.oldInvoiceNo ? `Against invoice ${inv.oldInvoiceNo}` : "On account";
};

/**
 * A line's Tax cell: the taxes its code charges, from the invoice's tax summary, joined with
 * " + "; else its rate, else "—" when it bears no tax. A line's tax code can differ from the
 * customer's, so each line spells its own out (OrderlineBOX printed only the code letter).
 */
export const lineTaxText = (inv: InvoiceDetail, l: InvoiceLine) => {
  const names = [
    ...new Set(
      inv.taxes
        .filter((t) => l.taxCode !== null && t.taxCode === l.taxCode)
        .map((t) => (t.ratePct > 0 ? invoiceTaxLabel(t) : t.name)),
    ),
  ];
  if (names.length > 0) return names.join(" + ");
  return l.taxRatePct === 0 && l.taxValue === 0 ? "—" : `${formatRate(l.taxRatePct)}%`;
};

/**
 * The pallets a line's goods shipped on are worth printing: they hold what it bills. A line amended
 * to bill fewer than shipped, or partly billed before, would contradict itself.
 */
export const palletsMatch = (l: Pick<InvoiceLine, "palletGroups" | "quantity">) =>
  l.palletGroups.length > 0 &&
  roundMoney(l.palletGroups.reduce((held, g) => held + g.pallets * g.quantity, 0)) === l.quantity;

/**
 * The references a line names of its own: theirs, its PO when it differs from the invoice's,
 * its delivery reference, and our order when the invoice covers several; then how the goods sit
 * on their pallets, and where they were made when the lines differ. "" when none.
 */
export const lineRefText = (inv: InvoiceDetail, l: InvoiceLine) =>
  [
    l.customerRef && `Your ref ${l.customerRef}`,
    l.customerPo && l.customerPo !== inv.customerPo && `Your PO ${l.customerPo}`,
    l.deliveryRef && `Your delivery ref ${l.deliveryRef}`,
    inv.salesOrderNo === null && l.orderNo !== null && `Our order ${l.orderNo}`,
    palletsMatch(l) && `Pallets: ${palletBreakdown(l)}`,
    ...(invoiceOriginMarks(inv).length > 0 ? [] : l.originMarks),
  ]
    .filter(Boolean)
    .join(" · ");

/** The tax registration numbers in the footer: the tax codes', then the company's for the rest. */
export const taxRegistrations = (
  inv: InvoiceDetail,
  company: CompanySettings | null,
): ReadonlyArray<readonly [string, string]> => {
  const byName = new Map(
    inv.taxes.filter((t) => t.registrationNo).map((t) => [t.name, t.registrationNo]),
  );
  for (const r of company?.taxRegistrations ?? []) {
    if (!byName.has(r.name)) byName.set(r.name, r.number);
  }
  return [...byName.entries()];
};

/** What an email of invoices needs of each: a row of the register, or the invoice itself. */
export type EmailedInvoice = Pick<
  InvoiceSummary,
  | "type"
  | "invoiceNo"
  | "invoiceDate"
  | "customerCode"
  | "customerName"
  | "customerPo"
  | "despatchNo"
  | "status"
> & { readonly signedBol: InvoiceSummary["signedBol"] | InvoiceDetail["signedBol"] };

export const poOf = (invoice: EmailedInvoice) => invoice.customerPo.trim();

/** What the email says: the documents, their POs, and the signed BOLs when they go too. */
export const invoiceEmailText = (
  invoices: ReadonlyArray<EmailedInvoice>,
  withSignedBol: ReadonlyArray<EmailedInvoice>,
  senderName: string,
  company: CompanySettings | null,
): string => {
  const what = (i: EmailedInvoice) =>
    `${documentTitle(i.type).toLowerCase()} ${i.invoiceNo}, dated ${formatDate(i.invoiceDate)}`;
  const [only] = invoices;
  return [
    "Hello,",
    "",
    ...(invoices.length === 1 && only
      ? [
          `Attached is ${what(only)}${poOf(only) === "" ? "" : `, for your PO ${poOf(only)}`}.`,
          ...(withSignedBol.length > 0
            ? [`The signed BOL ${only.despatchNo} follows it in the same PDF.`]
            : []),
        ]
      : [
          "Attached in one PDF:",
          ...invoices.map((i) => `- ${what(i)}${poOf(i) === "" ? "" : `, PO ${poOf(i)}`}`),
          ...(withSignedBol.length === 0
            ? []
            : [
                "",
                withSignedBol.length === invoices.length
                  ? "Each one's signed BOL follows it."
                  : `The signed BOL follows ${withSignedBol.map((i) => i.invoiceNo).join(", ")}.`,
              ]),
        ]),
    "",
    signOff(senderName, company),
  ].join("\n");
};
