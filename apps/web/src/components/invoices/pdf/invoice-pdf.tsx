import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, InvoiceDetail } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  creditsText,
  documentTitle,
  invoiceOriginMarks,
  invoicesTitle,
  invoiceTaxLabel,
  lineAdjustments,
  lineRefText,
  lineTaxText,
  perText,
  printedTaxes,
  reprintMark,
  shipmentFacts,
  statusBanner,
  taxedGoods,
  taxRegistrations,
} from "@/components/invoices/invoice-wording";
import { documentStart } from "@/components/pdf/kit/batch";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  PdfAddressBlock,
  type PdfFact,
  PdfFactList,
  PdfFromAddress,
  PdfLetterhead,
  PdfSectionHeading,
  remOf,
} from "@/components/pdf/kit/letterhead";
import { autoTableWidths, type PdfFont, widest } from "@/components/pdf/kit/measure";
import { PageFooter, PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { TNUM } from "@/components/pdf/kit/text";
import {
  COLORS,
  FONT,
  LEADING,
  LETTER,
  type PdfStyle,
  px,
  textSize,
} from "@/components/pdf/kit/theme";
import { anywhereMinWidth, WRAP_ANYWHERE } from "@/components/pdf/kit/wrap";
import { companyLetterhead } from "@/lib/company-address";
import { amount, formatDate, formatNumber, linePrice } from "@/lib/format";

/**
 * An invoice or credit note as the customer gets it, a PDF drawn by react-pdf with no browser:
 * the account and delivery addresses, the lines with their prices, goods, each tax on its own
 * line (GST and PST apart) and the total, the due date and where to pay, under RL Packaging's
 * own address and tax registrations (Setup › Company). A reprint is marked "Copy"; a draft or
 * a void one says so across the top. A line marked `spaceBefore` prints with a gap above it.
 * Pure: no hooks, no RPC; the fonts must be registered first.
 *
 * Laid out as the HTML invoice printed, sized in its CSS pixels (`u`, in rem, so a page shrunk
 * to fit shrinks as a whole). Several print one after another, each from a new page, each set
 * as its `TableFit` says (invoice-pdf-file.tsx): over several pages the lines' heading repeats,
 * a line never parts, the last lines go over with the totals, and the foot of each page says
 * "Invoice 500123 · Page 2 of 3".
 */

/** The body: `text-[12px]`, 9 pt. */
const BASE = px(12);
const u = remOf(BASE);
/** Points at full size, in rem. */
const r = (points: number) => `${points / BASE}rem`;

type Line = InvoiceDetail["lines"][number];

export interface InvoicePdfPage {
  readonly invoice: InvoiceDetail;
  readonly fit: TableFit;
}

export interface InvoicePdfProps {
  readonly pages: ReadonlyArray<InvoicePdfPage>;
  /** RL Packaging's details; null prints the logo and name only. */
  readonly company: CompanySettings | null;
  /** Reprints: every document marked "Copy", so it is not taken for a second original. */
  readonly copy?: boolean;
  /** The PDF's title; "Invoice 500123" for one. */
  readonly title?: string;
  readonly onLayout?: OnLayout | undefined;
}

export function InvoicePdf({ pages, company, copy = false, title, onLayout }: InvoicePdfProps) {
  return (
    <PdfDocument
      title={title ?? invoicesTitle(pages.map((p) => p.invoice))}
      subject="Invoice"
      onLayout={onLayout}
    >
      {pages.map(({ invoice, fit }, i) => (
        <InvoicePage
          key={invoice.invoiceNo}
          inv={invoice}
          fit={fit}
          company={company}
          copy={copy}
          index={i}
        />
      ))}
    </PdfDocument>
  );
}

const muted = { color: COLORS.muted } as const;

/** One invoice or credit note, from a new page. `index` is its place in a batch. */
function InvoicePage({
  inv,
  fit,
  company,
  copy,
  index,
}: {
  readonly inv: InvoiceDetail;
  readonly fit: TableFit;
  readonly company: CompanySettings | null;
  readonly copy: boolean;
  readonly index: number;
}) {
  /** A gap (CSS px) at its usual size, or its tightest when the page is closed up. */
  const t = (usual: number, tightest: number) => u(fit.tight ? tightest : usual);
  /** `space-y-5` between the sheet's parts. */
  const gap = t(20, 10);
  const title = documentTitle(inv.type);
  const credit = inv.type === "credit_note";
  const banner = statusBanner(inv);
  const mark = reprintMark(inv, copy);
  const registrations = taxRegistrations(inv, company);
  const from = companyLetterhead(company);
  const facts: ReadonlyArray<PdfFact> = [
    { label: `${title} no.`, value: String(inv.invoiceNo), mono: true },
    { label: "Date", value: formatDate(inv.invoiceDate) },
    ...(inv.amendedOn !== null ? [{ label: "Amended", value: formatDate(inv.amendedOn) }] : []),
    { label: "Account", value: inv.customerCode },
    ...(inv.customerPo ? [{ label: "Your PO", value: inv.customerPo }] : []),
    ...(inv.salesOrderNo !== null ? [{ label: "Our order", value: String(inv.salesOrderNo) }] : []),
    ...(inv.despatchNo !== null ? [{ label: "BOL", value: String(inv.despatchNo) }] : []),
    ...(inv.paymentTerms ? [{ label: "Terms", value: inv.paymentTerms }] : []),
    ...(inv.dueOn !== null ? [{ label: "Due", value: formatDate(inv.dueOn) }] : []),
    ...shipmentFacts(inv).map(([label, value]) => ({ label, value })),
  ];
  const originMarks = invoiceOriginMarks(inv);
  const closing = (
    <View style={{ marginTop: gap }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
        <View
          style={{
            maxWidth: r((LETTER.contentWidth * 0.55) / fit.scale),
            flexShrink: 1,
            marginRight: u(32),
          }}
        >
          {inv.narrative ? (
            <View>
              <PdfSectionHeading u={u}>{credit ? "Reason" : "Notes"}</PdfSectionHeading>
              <Text {...WRAP_ANYWHERE}>{inv.narrative}</Text>
            </View>
          ) : null}
          {originMarks.length > 0 ? (
            <View style={{ marginTop: inv.narrative ? t(8, 4) : 0 }}>
              {originMarks.map((mark) => (
                <Text key={mark} style={{ fontWeight: 500 }}>
                  {mark}
                </Text>
              ))}
            </View>
          ) : null}
          {credit && inv.goodsBack === "restocked" ? (
            <Text style={{ marginTop: inv.narrative ? t(8, 4) : 0 }}>Goods returned.</Text>
          ) : null}
          {!credit && company ? (
            <View style={{ marginTop: inv.narrative || originMarks.length > 0 ? t(8, 4) : 0 }}>
              <PdfSectionHeading u={u}>Remit to</PdfSectionHeading>
              <Text style={{ fontWeight: 500 }}>{from.name}</Text>
              {from.address.map((line) => (
                <Text key={line}>{line}</Text>
              ))}
              {company.paymentInstructions ? (
                <Text style={{ marginTop: u(4) }}>{company.paymentInstructions}</Text>
              ) : null}
              {inv.dueOn !== null ? (
                <Text style={{ marginTop: u(4), fontWeight: 500 }}>
                  Payment due by {formatDate(inv.dueOn)}, quoting invoice {inv.invoiceNo}.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
        {/* ml-auto w-72 shrink-0 space-y-1 */}
        <View style={{ marginLeft: "auto", width: u(288), flexShrink: 0 }}>
          <TotalRow first label={<Text>Goods</Text>} value={amount(inv.goodsTotal)} />
          {printedTaxes(inv.taxes).map((tax) => (
            <TotalRow
              key={`${tax.name}-${tax.ratePct}-${tax.registrationNo}`}
              label={
                <Text>
                  {invoiceTaxLabel(tax)}
                  {taxedGoods(tax) !== null ? (
                    <Text style={[muted, { fontSize: u(10) }]}> on {amount(tax.goodsValue)}</Text>
                  ) : null}
                </Text>
              }
              value={amount(tax.taxValue)}
            />
          ))}
          <View
            style={{
              marginTop: u(4),
              borderTopWidth: u(2),
              borderTopColor: COLORS.foreground,
              paddingTop: u(4),
            }}
          >
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "flex-end",
              }}
            >
              <Text style={{ fontWeight: 600 }}>{credit ? "Total credit" : "Total due"}</Text>
              <Text style={[{ ...textSize(u(14), LEADING.normal), fontWeight: 700 }, TNUM]}>
                {amount(inv.total)} {inv.currencyCode}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View
        style={{
          marginTop: gap,
          borderTopWidth: u(1),
          borderTopColor: COLORS.foreground30,
          paddingTop: t(8, 4),
          color: COLORS.muted,
          ...textSize(u(10), LEADING.normal),
        }}
      >
        {registrations.length > 0 ? (
          <Text>
            {registrations.map(([name, no]) => `${name} registration no. ${no}`).join(" · ")}
          </Text>
        ) : null}
        <Text style={{ marginTop: registrations.length > 0 ? u(2) : 0 }}>
          {from.name} · {title} {inv.invoiceNo} · {formatDate(inv.invoiceDate)}
          {mark ? ` · ${mark}` : ""}
        </Text>
      </View>
    </View>
  );
  return (
    <PdfPage
      fontSize={BASE * fit.scale}
      lineHeight={LEADING.normal}
      footer={<PageFooter label={`${title} ${inv.invoiceNo}`} />}
    >
      <View {...documentStart(index)}>
        <PdfLetterhead
          u={u}
          title={mark ? `${title} (${mark.toLowerCase()})` : title}
          subtitle={creditsText(inv) ?? undefined}
          from={
            from.lines.length > 0 ? (
              <PdfFromAddress u={u} name={from.name} lines={from.lines} />
            ) : undefined
          }
        >
          <PdfFactList u={u} facts={facts} />
        </PdfLetterhead>
        {mark ? (
          // Over the top of the sheet, centred, as the HTML placed it.
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, alignItems: "center" }}>
            <Text
              style={{
                borderWidth: u(2),
                borderColor: COLORS.foreground,
                borderRadius: u(6),
                paddingHorizontal: u(16),
                paddingVertical: u(2),
                ...textSize(u(15), LEADING.normal),
                fontWeight: 700,
                letterSpacing: u(4.5),
                textTransform: "uppercase",
              }}
            >
              {mark}
            </Text>
          </View>
        ) : null}
      </View>

      {banner ? (
        <View
          style={{
            marginTop: gap,
            borderWidth: u(2),
            borderColor: COLORS.foreground,
            borderRadius: u(6),
            paddingHorizontal: u(12),
            paddingVertical: u(6),
          }}
        >
          <Text
            style={{
              ...textSize(u(13), LEADING.normal),
              textAlign: "center",
              fontWeight: 600,
              letterSpacing: u(0.52),
              textTransform: "uppercase",
            }}
          >
            {banner}
          </Text>
        </View>
      ) : null}

      <View style={{ flexDirection: "row", marginTop: gap }}>
        <View style={{ flex: 1 }}>
          <PdfSectionHeading u={u}>{credit ? "Credit to" : "Bill to"}</PdfSectionHeading>
          <PdfAddressBlock address={inv.invoiceAddress} />
          {inv.customerTaxNumber ? (
            <Text style={[muted, { marginTop: u(4) }]}>Your tax no. {inv.customerTaxNumber}</Text>
          ) : null}
        </View>
        {/* A deposit is billed before anything ships. */}
        <View style={{ flex: 1, marginLeft: u(24) }}>
          {inv.depositOrderNo === null ? (
            <>
              <PdfSectionHeading u={u}>Shipped to</PdfSectionHeading>
              <PdfAddressBlock address={inv.deliveryAddress ?? inv.invoiceAddress} />
            </>
          ) : null}
        </View>
      </View>

      <LinesTable
        cells={lineCells(inv)}
        fit={fit}
        gap={gap}
        rowPad={t(6, 3)}
        lineGap={t(24, 8)}
        closing={closing}
      />
    </PdfPage>
  );
}

function TotalRow({
  label,
  value,
  first = false,
}: {
  readonly label: ReactNode;
  readonly value: string;
  readonly first?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "baseline",
        marginTop: first ? 0 : u(4),
      }}
    >
      {label}
      <Text style={[{ marginLeft: u(16) }, TNUM]}>{value}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------
// The lines

/** What each line shows, worked out once for both the cells and the column widths. */
const lineCells = (inv: InvoiceDetail) => {
  const units = new Map(inv.priceUnits.map((unit) => [unit.code, unit]));
  return inv.lines.map((l: Line, index) => ({
    key: l.id,
    gapBefore: l.spaceBefore && index > 0,
    description: itemText(l.description || "—"),
    detail:
      [l.partNo, l.isCharge && "Charge", lineAdjustments(l)].filter(Boolean).join(" · ") || null,
    ref: lineRefText(inv, l) || null,
    // A credit of tax alone has no quantity or price.
    quantity: l.taxCredit ? "" : formatNumber(l.quantity),
    price: l.taxCredit
      ? ""
      : linePrice(l.price, l.isCharge ? 0 : (units.get(l.priceUnitCode)?.perValue ?? 1)),
    per: l.taxCredit ? "" : perText(units.get(l.priceUnitCode)),
    tax: lineTaxText(inv, l),
    amount: amount(l.goodsValue),
  }));
};

type Cell = ReturnType<typeof lineCells>[number];

const BODY_FONT = { family: FONT.sans, weight: 400, size: BASE } as const;
const SMALL_FONT = { family: FONT.sans, weight: 400, size: px(11) } as const;
const TINY_FONT = { family: FONT.sans, weight: 400, size: px(10) } as const;
const HEAD_FONT = {
  family: FONT.sans,
  weight: 600,
  size: px(11),
  uppercase: true,
  letterSpacing: px(11) * 0.04,
} as const;
/** `pr-2` between the columns, in points. */
const CELL_PR = px(8);

/**
 * The columns' widths in points at full size across `available`, as Chrome's automatic table
 * layout shares them: the figures never wrap, the item wraps when it must.
 */
const columnWidths = (cells: ReadonlyArray<Cell>, available: number) => {
  const tnum = { ...BODY_FONT, tnum: true };
  const figure = (heading: string, cell: (c: Cell) => number, pad: number) => {
    const w = Math.max(widest([heading], HEAD_FONT), ...cells.map(cell)) + pad + 1;
    return { min: w, max: w };
  };
  const item = (measure: (text: string, font: PdfFont) => number) =>
    Math.max(
      widest(["Item"], HEAD_FONT),
      ...cells.map((c) =>
        Math.max(
          measure(c.description, { ...BODY_FONT, weight: 500 }),
          c.detail ? measure(c.detail, SMALL_FONT) : 0,
          c.ref ? measure(c.ref, SMALL_FONT) : 0,
        ),
      ),
    ) + CELL_PR;
  const [i = 0, q = 0, p = 0, t = 0, a = 0] = autoTableWidths(
    [
      { min: item(anywhereMinWidth), max: item((s, f) => widest([s], f)) },
      figure("Quantity", (c) => widest([c.quantity], tnum), CELL_PR),
      figure(
        "Price",
        (c) => widest([c.price], tnum) + (c.per ? widest([` ${c.per}`], TINY_FONT) : 0),
        CELL_PR,
      ),
      figure("Tax", (c) => widest([c.tax], tnum), CELL_PR),
      figure("Amount", (c) => widest([c.amount], { ...tnum, weight: 500 }), 0),
    ],
    available,
  );
  return { item: i, quantity: q, price: p, tax: t, amount: a };
};

/**
 * The lines, then `closing` (the notes, the totals and the footer). The last `fit.carry` lines
 * and the closing stay together, so the last page of one that runs over carries lines with the
 * totals, and the footer never stands alone.
 */
function LinesTable({
  cells,
  fit,
  gap,
  rowPad,
  lineGap,
  closing,
}: {
  readonly cells: ReadonlyArray<Cell>;
  readonly fit: TableFit;
  readonly gap: string;
  readonly rowPad: string;
  readonly lineGap: string;
  readonly closing: ReactNode;
}) {
  const w = columnWidths(cells, LETTER.contentWidth / fit.scale);
  const figure: PdfStyle = { textAlign: "right" };
  const headCell: PdfStyle = {
    paddingVertical: u(4),
    ...textSize(u(11), LEADING.normal),
    fontWeight: 600,
    letterSpacing: u(0.44),
    textTransform: "uppercase",
  };
  const cellPad = { paddingVertical: rowPad };
  const row = (c: Cell) => (
    <View key={c.key} wrap={false}>
      {/* A gap staff asked for above the line (layout only); none above the first. */}
      {c.gapBefore ? <View style={{ height: lineGap }} /> : null}
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          borderBottomWidth: u(1),
          borderBottomColor: COLORS.foreground20,
        }}
      >
        <View style={[cellPad, { width: r(w.item), paddingRight: r(CELL_PR) }]}>
          <Text {...WRAP_ANYWHERE} style={{ fontWeight: 500 }}>
            {c.description}
          </Text>
          {c.detail ? (
            <Text {...WRAP_ANYWHERE} style={[muted, textSize(u(11), LEADING.normal)]}>
              {c.detail}
            </Text>
          ) : null}
          {c.ref ? (
            <Text {...WRAP_ANYWHERE} style={[muted, textSize(u(11), LEADING.normal)]}>
              {c.ref}
            </Text>
          ) : null}
        </View>
        <Text style={[cellPad, figure, TNUM, { width: r(w.quantity), paddingRight: r(CELL_PR) }]}>
          {c.quantity}
        </Text>
        <Text style={[cellPad, figure, TNUM, { width: r(w.price), paddingRight: r(CELL_PR) }]}>
          {c.price}
          {c.per ? <Text style={[muted, { fontSize: u(10) }]}> {c.per}</Text> : null}
        </Text>
        <Text style={[cellPad, figure, TNUM, muted, { width: r(w.tax), paddingRight: r(CELL_PR) }]}>
          {c.tax}
        </Text>
        <Text style={[cellPad, figure, TNUM, { width: r(w.amount), fontWeight: 500 }]}>
          {c.amount}
        </Text>
      </View>
    </View>
  );
  const split = Math.max(0, cells.length - fit.carry);
  return (
    <View style={{ marginTop: gap }}>
      {/* At the top of each page the lines run onto. */}
      <View
        fixed
        style={{
          flexDirection: "row",
          borderBottomWidth: u(2),
          borderBottomColor: COLORS.foreground,
        }}
      >
        <Text style={[headCell, { width: r(w.item), paddingRight: r(CELL_PR) }]}>Item</Text>
        <Text style={[headCell, figure, { width: r(w.quantity), paddingRight: r(CELL_PR) }]}>
          Quantity
        </Text>
        <Text style={[headCell, figure, { width: r(w.price), paddingRight: r(CELL_PR) }]}>
          Price
        </Text>
        <Text style={[headCell, figure, { width: r(w.tax), paddingRight: r(CELL_PR) }]}>Tax</Text>
        <Text style={[headCell, figure, { width: r(w.amount) }]}>Amount</Text>
      </View>
      {cells.slice(0, split).map(row)}
      <View wrap={fit.loose}>
        {cells.slice(split).map(row)}
        {closing}
      </View>
    </View>
  );
}
