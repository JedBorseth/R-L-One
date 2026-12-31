import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, OrderAcknowledgement } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  CANCELLED_TEXT,
  changeTexts,
  chargeNote,
  chargeRows,
  closingText,
  enclosedText,
  isCancelled,
  lineDetails,
  linePrice,
  NO_PO_TEXT,
  notInTotal,
  palletRows,
  palletsUnder,
  revisedText,
  shipDateText,
  termsText,
} from "@/components/orders/acknowledgement-wording";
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
import { autoTableWidths, widest } from "@/components/pdf/kit/measure";
import { PageFooter, PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { TNUM, timesSigns } from "@/components/pdf/kit/text";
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
import { amount, date, qty } from "@/lib/format";
import { acknowledgementsTitle } from "./make-acknowledgement-pdf";

/**
 * The order acknowledgement as the customer gets it, a PDF drawn by react-pdf with no browser:
 * who to call (our address, phone and email under the logo, as on the invoice), bill-to and ship-to, their PO (or a request for it), our quote, the ship date, the terms
 * F.O.B. our plant, each line with its price and amount and its pallets under it, the charges, the
 * total with taxes extra, and the over/under tolerance. Staff without `prices.view` get it with the
 * prices and total blank (the server leaves them out). Pure: no hooks, no RPC; the fonts must be
 * registered first, Inter's italic too (kit/fonts-italic.ts).
 *
 * Laid out as the HTML acknowledgement printed, sized in its CSS pixels (`u`, in rem, so a page
 * shrunk to fit shrinks as a whole). Several print one after another, each from a new page, each
 * set as its `TableFit` says (acknowledgement-pdf-file.tsx): over several pages the table's
 * heading repeats, a row never parts, the last rows go over with the total, and the foot of each
 * page says "Order acknowledgement 1234 · Page 2 of 3".
 */

/** The body: `text-[12px]`, 9 pt. */
const BASE = px(12);
const u = remOf(BASE);
/** Points at full size, in rem. */
const r = (points: number) => `${points / BASE}rem`;
/** `text-brand`, which asks for the PO. */
const BRAND = "#d67523";

export interface AcknowledgementPdfProps {
  readonly pages: ReadonlyArray<{ readonly ack: OrderAcknowledgement; readonly fit: TableFit }>;
  readonly company: CompanySettings | null;
  /** The PDF's title; "Order acknowledgement 1234" for one. */
  readonly title?: string;
  readonly onLayout?: OnLayout | undefined;
}

export function AcknowledgementPdf({ pages, company, title, onLayout }: AcknowledgementPdfProps) {
  return (
    <PdfDocument
      title={title ?? acknowledgementsTitle(pages.map((p) => p.ack))}
      subject="Order acknowledgement"
      onLayout={onLayout}
    >
      {pages.map(({ ack, fit }, i) => (
        <AcknowledgementPage key={ack.orderNo} ack={ack} company={company} fit={fit} index={i} />
      ))}
    </PdfDocument>
  );
}

/** One acknowledgement, from a new page. `index` is its place in a batch. */
function AcknowledgementPage({
  ack,
  company,
  fit,
  index,
}: {
  readonly ack: OrderAcknowledgement;
  readonly company: CompanySettings | null;
  readonly fit: TableFit;
  readonly index: number;
}) {
  /** A gap (CSS px) at its usual size, or its tightest when the page is closed up. */
  const t = (usual: number, tightest: number) => u(fit.tight ? tightest : usual);
  /** `space-y-5` between the sheet's parts. */
  const gap = t(20, 10);
  const shipTo = ack.deliveryAddress ?? ack.invoiceAddress;
  const from = companyLetterhead(company);
  const revised = isCancelled(ack) ? null : revisedText(ack);
  const pallets = palletRows(ack);
  const leftOut = notInTotal(
    chargeRows(ack).some((c) => c.recurring),
    pallets.length > 0,
  );
  const facts: ReadonlyArray<PdfFact> = [
    ack.customerPo
      ? { label: "Your PO", value: ack.customerPo, weight: 600 }
      : { label: "Your PO", value: NO_PO_TEXT, italic: true, color: BRAND },
    { label: "Our order", value: String(ack.orderNo), mono: true },
    { label: "Order date", value: date(ack.orderDate) },
    { label: "Account", value: ack.customerCode },
    ...(ack.orderedBy ? [{ label: "Ordered by", value: ack.orderedBy }] : []),
    ...(ack.quoteNos.length > 0
      ? [
          {
            label: ack.quoteNos.length === 1 ? "Our quote" : "Our quotes",
            value: ack.quoteNos.join(", "),
          },
        ]
      : []),
  ];
  const closing = (
    <View>
      <View style={{ flexDirection: "row", alignItems: "flex-start", marginTop: gap }}>
        <View style={{ maxWidth: r((LETTER.contentWidth * 0.55) / fit.scale), marginRight: u(32) }}>
          {ack.specialInstructions ? (
            <View>
              <PdfSectionHeading u={u}>Special instructions</PdfSectionHeading>
              <Text {...WRAP_ANYWHERE}>{ack.specialInstructions}</Text>
            </View>
          ) : null}
          {ack.documents.length > 0 ? (
            <View style={{ marginTop: ack.specialInstructions ? t(8, 4) : 0 }}>
              <PdfSectionHeading u={u}>Enclosed</PdfSectionHeading>
              {ack.documents.map((d) => (
                <Text key={`${d.reference}-${d.lineNos.join(",")}`}>{enclosedText(d)}</Text>
              ))}
            </View>
          ) : null}
        </View>
        {/* ml-auto w-72 space-y-1 */}
        <View style={{ marginLeft: "auto", width: u(288) }}>
          <View
            style={{ borderTopWidth: u(2), borderTopColor: COLORS.foreground, paddingTop: u(4) }}
          >
            <TotalRow
              label={<Text style={{ fontWeight: 600 }}>Total {ack.currencyCode}</Text>}
              value={
                <Text style={[{ ...textSize(u(14), LEADING.normal), fontWeight: 700 }, TNUM]}>
                  {amount(ack.total)}
                </Text>
              }
            />
          </View>
          {isCancelled(ack) ? null : (
            <View style={{ marginTop: u(4) }}>
              <TotalRow label={<Text>Taxes</Text>} value={<Text>extra as applicable</Text>} />
            </View>
          )}
          {leftOut ? (
            <Text
              style={{ marginTop: u(4), color: COLORS.muted, ...textSize(u(10), LEADING.normal) }}
            >
              {leftOut}
            </Text>
          ) : null}
        </View>
      </View>

      <View
        style={{
          marginTop: gap,
          borderTopWidth: u(1),
          borderTopColor: COLORS.foreground30,
          paddingTop: t(8, 4),
          color: COLORS.muted,
          ...textSize(u(11), LEADING.normal),
        }}
      >
        <Text>{closingText(ack)}</Text>
        <Text style={{ marginTop: u(2), ...textSize(u(10), LEADING.normal) }}>
          RL Packaging · Order acknowledgement {ack.orderNo}
        </Text>
      </View>
    </View>
  );
  return (
    <PdfPage
      fontSize={BASE * fit.scale}
      lineHeight={LEADING.normal}
      footer={<PageFooter label={`Order acknowledgement ${ack.orderNo}`} />}
    >
      <View {...documentStart(index)}>
        <PdfLetterhead
          u={u}
          title={revised === null ? "Order acknowledgement" : "Revised order acknowledgement"}
          from={
            from.lines.length > 0 ? (
              <PdfFromAddress u={u} name={from.name} lines={from.lines} />
            ) : undefined
          }
        >
          <PdfFactList u={u} facts={facts} />
        </PdfLetterhead>
      </View>

      {isCancelled(ack) ? (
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
            {CANCELLED_TEXT}
          </Text>
        </View>
      ) : null}

      {revised !== null ? (
        <View
          style={{
            marginTop: gap,
            borderWidth: u(1.5),
            borderColor: COLORS.foreground,
            borderRadius: u(6),
            paddingHorizontal: u(12),
            paddingVertical: u(6),
          }}
        >
          <Text style={{ fontWeight: 600 }}>
            {revised}: this replaces the acknowledgement we sent you before.
          </Text>
          {changeTexts(ack).map((change) => (
            <Text key={change} {...WRAP_ANYWHERE}>
              {change}
            </Text>
          ))}
        </View>
      ) : null}

      {/* grid-cols-3 gap-6 */}
      <View style={{ flexDirection: "row", marginTop: gap }}>
        <View style={{ flex: 1 }}>
          <PdfSectionHeading u={u}>Bill to</PdfSectionHeading>
          <PdfAddressBlock address={ack.invoiceAddress} />
        </View>
        <View style={{ flex: 1, marginLeft: u(24) }}>
          <PdfSectionHeading u={u}>Ship to</PdfSectionHeading>
          <PdfAddressBlock address={shipTo} />
        </View>
        <View style={{ flex: 1, marginLeft: u(24) }}>
          <PdfSectionHeading u={u}>Ship date</PdfSectionHeading>
          <Text style={{ fontWeight: 600 }}>{shipDateText(ack)}</Text>
          <View style={{ marginTop: t(12, 6) }}>
            <PdfSectionHeading u={u}>Terms</PdfSectionHeading>
            <Text>{termsText(ack)}</Text>
          </View>
        </View>
      </View>

      <LinesTable
        ack={ack}
        rows={tableRows(ack, pallets)}
        fit={fit}
        gap={gap}
        rowPad={t(6, 3)}
        closing={closing}
      />
    </PdfPage>
  );
}

function TotalRow({ label, value }: { readonly label: ReactNode; readonly value: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
      {label}
      <View style={{ marginLeft: u(16) }}>{value}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------
// The lines

/** A row as the table prints it: a title and notes, then the three figure columns. */
interface Row {
  readonly key: string;
  /** The order's line number, which the closing words go by; "" on a charge or pallets. */
  readonly no: string;
  readonly title: string;
  readonly notes: ReadonlyArray<string>;
  readonly qty: string;
  readonly price: string;
  /** Small and muted after the price: "each", "per 1,000", "a pallet". */
  readonly priceUnit: string;
  readonly amount: string;
  /** Small and muted after the amount: "each shipment". */
  readonly amountNote: string;
  /** A line's pallets: never on another page than the line, which is the row before. */
  readonly underLine?: boolean;
}

const tableRows = (
  ack: OrderAcknowledgement,
  pallets: ReturnType<typeof palletRows>,
): ReadonlyArray<Row> => [
  ...ack.lines.flatMap((l): ReadonlyArray<Row> => {
    const p = linePrice(ack, l);
    return [
      {
        key: `line-${l.lineNo}`,
        no: String(l.lineNo),
        title: itemText(l.description || "—"),
        notes: lineDetails(ack, l).map(timesSigns),
        qty: qty(l.quantity),
        price: p.price,
        priceUnit: p.unit,
        amount: p.amount,
        amountNote: "",
      },
      ...palletsUnder(pallets, l).map((row) => ({
        key: `pallets-${row.lineNo}`,
        no: "",
        title: row.title,
        notes: [row.note],
        qty: row.pallets === null ? "—" : qty(row.pallets),
        price: amount(row.price),
        priceUnit: "a pallet",
        amount: row.total === null ? "—" : amount(row.total),
        amountNote: "",
        underLine: true,
      })),
    ];
  }),
  ...chargeRows(ack).map((c) => ({
    key: `charge-${c.id}`,
    no: "",
    title: c.description,
    notes: [chargeNote(c)],
    qty: "1",
    price: amount(c.value),
    priceUnit: "",
    amount: amount(c.value),
    amountNote: c.recurring ? "each shipment" : "",
  })),
];

/** The rows by what must stay on one page: a line with its pallets, and each other row alone. */
const together = (rows: ReadonlyArray<Row>): ReadonlyArray<ReadonlyArray<Row>> => {
  const groups: Array<Array<Row>> = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (row.underLine && last) last.push(row);
    else groups.push([row]);
  }
  return groups;
};

const BODY_FONT = { family: FONT.sans, weight: 400, size: BASE } as const;
const NOTE_FONT = { family: FONT.sans, weight: 400, size: px(11) } as const;
const SMALL_FONT = { family: FONT.sans, weight: 400, size: px(10) } as const;
const HEAD_FONT = {
  family: FONT.sans,
  weight: 600,
  size: px(11),
  uppercase: true,
  letterSpacing: px(11) * 0.04,
} as const;
/** `pr-2` between the columns, in points. */
const CELL_PR = px(8);
/** `ml-1` before a small unit or note, in points. */
const SMALL_GAP = px(4);

/**
 * The columns' widths in points at full size across `available`, as Chrome's automatic table
 * layout shares them: the figures never wrap, the description wraps when it must.
 */
const columnWidths = (rows: ReadonlyArray<Row>, available: number) => {
  const head = (s: string) => widest([s], HEAD_FONT);
  const small = (s: string) => (s ? SMALL_GAP + widest([s], SMALL_FONT) : 0);
  const figure = (heading: string, cell: (row: Row) => number, pad: number) => {
    const w = Math.max(head(heading), ...rows.map(cell)) + pad + 1;
    return { min: w, max: w };
  };
  const texts = rows.flatMap((row) => [row.title]);
  const notes = rows.flatMap((row) => row.notes);
  const description = {
    min:
      Math.max(
        head("Description"),
        ...texts.map((s) => anywhereMinWidth(s, { ...BODY_FONT, weight: 500 })),
        ...notes.map((s) => anywhereMinWidth(s, NOTE_FONT)),
      ) + CELL_PR,
    max:
      Math.max(
        head("Description"),
        widest(texts, { ...BODY_FONT, weight: 500 }),
        widest(notes, NOTE_FONT),
      ) + CELL_PR,
  };
  const tnum = { ...BODY_FONT, tnum: true };
  const [no = 0, desc = 0, q = 0, p = 0, a = 0] = autoTableWidths(
    [
      figure("#", (row) => widest([row.no], tnum), CELL_PR),
      description,
      figure("Qty", (row) => widest([row.qty], tnum), CELL_PR),
      figure("Unit price", (row) => widest([row.price], tnum) + small(row.priceUnit), CELL_PR),
      figure(
        "Amount",
        (row) => widest([row.amount], { ...tnum, weight: 500 }) + small(row.amountNote),
        0,
      ),
    ],
    available,
  );
  return { no, description: desc, qty: q, price: p, amount: a };
};

const muted = { color: COLORS.muted } as const;

/**
 * The lines, then `closing` (the notes, the total and the footer). The last `fit.carry` rows
 * (one more when the first of them is a line's pallets) and the closing stay together, so the last
 * page of one that runs over carries rows with the total.
 */
function LinesTable({
  ack,
  rows,
  fit,
  gap,
  rowPad,
  closing,
}: {
  readonly ack: OrderAcknowledgement;
  readonly rows: ReadonlyArray<Row>;
  readonly fit: TableFit;
  readonly gap: string;
  readonly rowPad: string;
  readonly closing: ReactNode;
}) {
  const w = columnWidths(rows, LETTER.contentWidth / fit.scale);
  const figure: PdfStyle = { textAlign: "right" };
  const headCell: PdfStyle = {
    paddingVertical: u(4),
    ...textSize(u(11), LEADING.normal),
    fontWeight: 600,
    letterSpacing: u(0.44),
    textTransform: "uppercase",
  };
  const row = (x: Row) => (
    <View
      key={x.key}
      wrap={false}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        borderBottomWidth: u(1),
        borderBottomColor: COLORS.foreground20,
        paddingVertical: rowPad,
      }}
    >
      <Text style={[muted, TNUM, { width: r(w.no), paddingRight: r(CELL_PR) }]}>{x.no}</Text>
      <View style={{ width: r(w.description), paddingRight: r(CELL_PR) }}>
        <Text {...WRAP_ANYWHERE} style={{ fontWeight: 500 }}>
          {x.title}
        </Text>
        {x.notes.map((n) => (
          <Text key={n} {...WRAP_ANYWHERE} style={[muted, textSize(u(11), LEADING.normal)]}>
            {n}
          </Text>
        ))}
      </View>
      <Text style={[figure, TNUM, { width: r(w.qty), paddingRight: r(CELL_PR) }]}>{x.qty}</Text>
      <Text style={[figure, TNUM, { width: r(w.price), paddingRight: r(CELL_PR) }]}>
        {x.price}
        {x.priceUnit ? <Text style={[muted, { fontSize: u(10) }]}> {x.priceUnit}</Text> : null}
      </Text>
      <Text style={[figure, TNUM, { width: r(w.amount), fontWeight: 500 }]}>
        {x.amount}
        {x.amountNote ? <Text style={[muted, { fontSize: u(10) }]}> {x.amountNote}</Text> : null}
      </Text>
    </View>
  );
  const carried = Math.max(0, rows.length - fit.carry);
  const split = rows[carried]?.underLine ? carried - 1 : carried;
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
        <Text style={[headCell, { width: r(w.no), paddingRight: r(CELL_PR) }]}>#</Text>
        <Text style={[headCell, { width: r(w.description), paddingRight: r(CELL_PR) }]}>
          Description
        </Text>
        <Text style={[headCell, figure, { width: r(w.qty), paddingRight: r(CELL_PR) }]}>Qty</Text>
        <Text style={[headCell, figure, { width: r(w.price), paddingRight: r(CELL_PR) }]}>
          Unit price
        </Text>
        <Text style={[headCell, figure, { width: r(w.amount) }]}>Amount</Text>
      </View>
      {together(rows.slice(0, split)).map((group) => (
        <View key={group[0]?.key} wrap={false}>
          {group.map(row)}
        </View>
      ))}
      <View wrap={fit.loose}>
        {rows.slice(split).map(row)}
        {ack.lines.length === 0 ? (
          <Text style={[muted, { paddingVertical: u(12) }]}>No lines on this order.</Text>
        ) : null}
        {closing}
      </View>
    </View>
  );
}
